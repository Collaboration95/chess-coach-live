// OpenAI Realtime (WebRTC) client for the voice chess coach.
// Flow: GET /token -> ephemeral client secret; POST https://api.openai.com/v1/realtime/calls (SDP) with it.

export type ToolDef = { name: string; description: string; parameters: object }; // JSON schema
export type LiveOpts = {
  instructions: string;
  tools: ToolDef[];
  handlers: Record<string, (args: any) => Promise<any>>; // result is JSON-stringified into function_call_output
  onTranscript: (id: string, role: 'user' | 'coach', text: string, final: boolean) => void; // text = full text so far for that item
  onState: (s: 'connecting' | 'listening' | 'thinking' | 'speaking' | 'idle') => void;
  onLatency: (ms: number) => void; // speech_stopped -> first coach audio, per turn
  onError?: (msg: string) => void;
  onToolCall?: (name: string, args: any, result: any) => void;
  startMuted?: boolean; // mic track disabled from the start (text-start mode)
};

type State = Parameters<LiveOpts['onState']>[0];

const TOKEN_URL: string = (import.meta as any).env?.VITE_TOKEN_URL || '/token';
const CALLS_URL = 'https://api.openai.com/v1/realtime/calls';

export async function connect(opts: LiveOpts): Promise<{ stop(): void; send(ev: object): void; say(text: string): void; pause(): void; resume(): void; mute(m: boolean): void }> {
  let state: State = 'idle';
  let stopped = false;
  let paused = false;
  let muted = !!opts.startMuted;
  const setState = (s: State) => {
    if ((stopped || paused) && s !== 'idle') return;
    if (s !== state) {
      state = s;
      opts.onState(s);
    }
  };
  const err = (m: string) => {
    console.error('[live]', m);
    opts.onError?.(m);
  };
  setState('connecting');

  let mic: MediaStream | undefined;
  let pc: RTCPeerConnection | undefined;
  let audioEl: HTMLAudioElement | undefined;
  let dc: RTCDataChannel | undefined;

  const stop = () => {
    stopped = true;
    try { dc?.close(); } catch {}
    try { pc?.close(); } catch {}
    mic?.getTracks().forEach((t) => t.stop());
    audioEl?.remove();
    state = 'idle';
    opts.onState('idle');
  };

  try {
    // 1. ephemeral secret
    const tr = await fetch(TOKEN_URL);
    if (!tr.ok) throw new Error(`token endpoint HTTP ${tr.status}`);
    const tok = await tr.json();
    if (!tok.value) throw new Error(tok.error || 'no client secret in /token response');

    // 2. mic + peer connection
    mic = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
    });
    pc = new RTCPeerConnection();
    audioEl = document.createElement('audio');
    audioEl.autoplay = true;
    audioEl.style.display = 'none';
    document.body.appendChild(audioEl);
    pc.ontrack = (e) => {
      audioEl!.srcObject = e.streams[0];
      audioEl!.play().catch(() => {});
    };
    if (muted) mic.getAudioTracks().forEach((t) => (t.enabled = false));
    mic.getTracks().forEach((t) => pc!.addTrack(t, mic!));
    dc = pc.createDataChannel('oai-events');

    // events sent before the data channel opens are queued and flushed (after session.update) on open
    const queue: object[] = [];
    const send = (ev: object) => {
      if (dc && dc.readyState === 'open') dc.send(JSON.stringify(ev));
      else if (!stopped) queue.push(ev);
    };

    // ---- per-session state ----
    const userText = new Map<string, string>();
    const coachText = new Map<string, string>();
    let speechStoppedAt: number | null = null;
    let audioPlaying = false;
    let pendingCreate = false;
    // function calls: started on args.done, collected + answered on response.done
    const callRuns = new Map<string, Promise<void>>(); // call_id -> promise
    const callResults = new Map<string, string>(); // call_id -> json output

    const markFirstAudio = () => {
      if (speechStoppedAt != null) {
        const ms = Math.round(performance.now() - speechStoppedAt);
        speechStoppedAt = null;
        opts.onLatency(ms);
      }
    };

    const runCall = (call_id: string, name: string, argStr: string) => {
      if (callRuns.has(call_id)) return;
      callRuns.set(
        call_id,
        (async () => {
          let args: any = {};
          let result: any;
          try {
            args = argStr ? JSON.parse(argStr) : {};
            const h = opts.handlers[name];
            if (!h) throw new Error(`unknown tool ${name}`);
            result = await h(args);
          } catch (e: any) {
            result = { error: String(e?.message || e) };
          }
          callResults.set(call_id, JSON.stringify(result ?? null));
          try { opts.onToolCall?.(name, args, result); } catch {}
        })(),
      );
    };

    const handle = (ev: any) => {
      switch (ev.type) {
        case 'session.created':
        case 'session.updated':
          break;

        case 'input_audio_buffer.speech_started':
          if (audioPlaying || state === 'speaking') {
            // barge-in: kill local playback right away (server VAD cancels the response itself)
            send({ type: 'output_audio_buffer.clear' });
            audioPlaying = false;
          }
          speechStoppedAt = null;
          setState('listening');
          break;
        case 'input_audio_buffer.speech_stopped':
          speechStoppedAt = performance.now();
          setState('thinking');
          break;
        case 'input_audio_buffer.committed':
          // placeholder so the UI can order the user bubble before the coach reply
          if (ev.item_id && !userText.has(ev.item_id)) {
            userText.set(ev.item_id, '');
            opts.onTranscript(ev.item_id, 'user', '', false);
          }
          break;

        case 'conversation.item.input_audio_transcription.delta': {
          const t = (userText.get(ev.item_id) || '') + (ev.delta || '');
          userText.set(ev.item_id, t);
          opts.onTranscript(ev.item_id, 'user', t, false);
          break;
        }
        case 'conversation.item.input_audio_transcription.completed':
          userText.set(ev.item_id, ev.transcript || '');
          opts.onTranscript(ev.item_id, 'user', ev.transcript || '', true);
          break;
        case 'conversation.item.input_audio_transcription.failed':
          err('transcription failed: ' + (ev.error?.message || ''));
          break;

        case 'response.created':
          if (state !== 'speaking') setState('thinking');
          break;
        case 'response.output_audio.delta':
        case 'response.audio.delta':
          markFirstAudio();
          break;
        case 'output_audio_buffer.started':
          audioPlaying = true;
          markFirstAudio();
          setState('speaking');
          break;
        case 'output_audio_buffer.stopped':
        case 'output_audio_buffer.cleared':
          audioPlaying = false;
          setState('listening');
          break;

        case 'response.output_audio_transcript.delta':
        case 'response.audio_transcript.delta': {
          markFirstAudio();
          const t = (coachText.get(ev.item_id) || '') + (ev.delta || '');
          coachText.set(ev.item_id, t);
          opts.onTranscript(ev.item_id, 'coach', t, false);
          break;
        }
        case 'response.output_audio_transcript.done':
        case 'response.audio_transcript.done':
          coachText.set(ev.item_id, ev.transcript || coachText.get(ev.item_id) || '');
          opts.onTranscript(ev.item_id, 'coach', coachText.get(ev.item_id)!, true);
          break;

        case 'response.function_call_arguments.done':
          runCall(ev.call_id, ev.name, ev.arguments);
          break;

        case 'response.done': {
          const out: any[] = ev.response?.output || [];
          const calls = out.filter((o) => o.type === 'function_call' && o.status !== 'incomplete');
          if (ev.response?.status === 'failed') {
            err('response failed: ' + (ev.response?.status_details?.error?.message || JSON.stringify(ev.response?.status_details || {})));
          }
          if (calls.length) {
            for (const c of calls) runCall(c.call_id, c.name, c.arguments); // no-op if already started
            const ids = calls.map((c) => c.call_id);
            Promise.all(ids.map((id) => callRuns.get(id))).then(() => {
              for (const id of ids) {
                send({
                  type: 'conversation.item.create',
                  item: { type: 'function_call_output', call_id: id, output: callResults.get(id) ?? 'null' },
                });
                callRuns.delete(id);
                callResults.delete(id);
              }
              if (paused) pendingCreate = true; else send({ type: 'response.create' });
            });
          } else if (!audioPlaying) {
            setState('listening');
          }
          break;
        }
        case 'error':
          err(ev.error?.message || JSON.stringify(ev.error || ev));
          break;
        default:
          break;
      }
    };

    dc.onmessage = (e) => {
      let ev: any;
      try { ev = JSON.parse(e.data); } catch { return; }
      try { handle(ev); } catch (x: any) { err('event handler: ' + (x?.message || x)); }
    };
    dc.onopen = () => {
      send({
        type: 'session.update',
        session: {
          type: 'realtime',
          instructions: opts.instructions,
          tools: opts.tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters })),
          tool_choice: 'auto',
        },
      });
      setState('listening');
      for (const ev of queue.splice(0)) send(ev);
    };
    dc.onclose = () => {
      if (!stopped) {
        err('data channel closed');
        stop();
      }
    };
    pc.onconnectionstatechange = () => {
      if (pc && (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') && !stopped) {
        err('connection ' + pc.connectionState);
        stop();
      }
    };

    // 3. SDP exchange
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdpRes = await fetch(CALLS_URL, {
      method: 'POST',
      body: offer.sdp,
      headers: { Authorization: `Bearer ${tok.value}`, 'Content-Type': 'application/sdp' },
    });
    if (!sdpRes.ok) throw new Error(`SDP exchange HTTP ${sdpRes.status}: ${(await sdpRes.text()).replace(/\s+/g, " ").slice(0, 400)}`);
    await pc.setRemoteDescription({ type: 'answer', sdp: await sdpRes.text() });

    return {
      stop,
      send,
      pause() {
        if (paused) return;
        paused = true;
        mic?.getAudioTracks().forEach((t) => (t.enabled = false));
        if (audioEl) audioEl.muted = true;
        send({ type: 'response.cancel' });
        send({ type: 'output_audio_buffer.clear' });
        audioPlaying = false;
        speechStoppedAt = null;
        state = 'idle';
        opts.onState('idle');
      },
      resume() {
        if (!paused) return;
        paused = false;
        state = 'idle';
        mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
        if (audioEl) audioEl.muted = false;
        setState('listening');
        if (pendingCreate) { pendingCreate = false; send({ type: 'response.create' }); }
      },
      /** Disable/enable only the mic track; the coach keeps talking. Stays muted across pause/resume. */
      mute(m: boolean) {
        muted = !!m;
        if (!paused) mic?.getAudioTracks().forEach((t) => (t.enabled = !muted));
      },
      say(text: string) {
        send({ type: 'conversation.item.create', item: { type: 'message', role: 'user', content: [{ type: 'input_text', text }] } });
        send({ type: 'response.create' });
      },
    };
  } catch (e: any) {
    err(String(e?.message || e));
    stop();
    throw e;
  }
}
