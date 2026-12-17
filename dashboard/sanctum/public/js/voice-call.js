/**
 * Voice Call — Browser-based voice interaction.
 *
 * Push-to-talk or toggle mode. Records audio via MediaRecorder,
 * streams to server via WebSocket, plays back TTS response.
 */

const { escapeHtml } = window.sanctumUtils;

let ws = null;
let mediaRecorder = null;
let audioChunks = [];
let isRecording = false;
let callState = 'idle'; // idle | connecting | listening | thinking | speaking
let overlay = null;
let player = null;    // the answer that is being played
let lastError = '';   // shown until the next recording
let released = false; // the talk button was let go before the microphone was ready

/**
 * Open the voice call overlay UI.
 */
export function openVoiceCall() {
  if (overlay) return; // Already open

  overlay = document.createElement('div');
  overlay.id = 'voice-call-overlay';
  overlay.innerHTML = `
    <div class="voice-call-panel">
      <div class="voice-call-header">
        <span class="voice-call-title">Voice Call</span>
        <button class="btn btn-small" id="voice-call-close">✕</button>
      </div>

      <div class="voice-call-visualizer" id="voice-visualizer">
        <div class="voice-orb" id="voice-orb"></div>
      </div>

      <div class="voice-call-status" id="voice-status">Initializing...</div>

      <div class="voice-call-transcript" id="voice-transcript"></div>

      <div class="voice-call-controls">
        <button class="voice-btn voice-btn-talk" id="voice-talk-btn" disabled>
          <span class="voice-btn-icon">🎤</span>
          <span class="voice-btn-label">Hold to Speak</span>
        </button>
        <button class="voice-btn voice-btn-end" id="voice-end-btn">
          <span class="voice-btn-icon">⏻</span>
          <span class="voice-btn-label">End Call</span>
        </button>
      </div>
    </div>
  `;

  document.body.appendChild(overlay);

  // Event listeners
  document.getElementById('voice-call-close').addEventListener('click', endCall);
  document.getElementById('voice-end-btn').addEventListener('click', endCall);

  const talkBtn = document.getElementById('voice-talk-btn');
  talkBtn.addEventListener('mousedown', startRecording);
  talkBtn.addEventListener('mouseup', stopRecording);
  talkBtn.addEventListener('mouseleave', stopRecording);
  // Touch support
  talkBtn.addEventListener('touchstart', (e) => { e.preventDefault(); startRecording(); });
  talkBtn.addEventListener('touchend', (e) => { e.preventDefault(); stopRecording(); });

  // Keyboard shortcut: Space to talk
  overlay.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !isRecording && callState === 'listening') {
      e.preventDefault();
      startRecording();
    }
    if (e.code === 'Escape') endCall();
  });
  overlay.addEventListener('keyup', (e) => {
    if (e.code === 'Space' && isRecording) {
      e.preventDefault();
      stopRecording();
    }
  });

  // Focus overlay for keyboard events
  overlay.tabIndex = 0;
  overlay.focus();

  connectWebSocket();
}

/**
 * Connect WebSocket to voice endpoint.
 */
function connectWebSocket() {
  setState('connecting');

  // Browser sends HttpOnly cookie automatically on same-origin WebSocket upgrade
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  ws = new WebSocket(`${proto}//${location.host}/api/voice/call`);

  ws.onopen = () => {
    setState('listening');
    setStatus('Connected — Hold Space or the mic button to speak');
    document.getElementById('voice-talk-btn').disabled = false;
  };

  ws.onmessage = (event) => {
    try {
      const msg = JSON.parse(event.data);
      handleServerMessage(msg);
    } catch (err) {
      console.error('[Voice] Parse error:', err);
    }
  };

  ws.onclose = () => {
    if (callState !== 'idle') {
      setState('idle');
      setStatus('Connection lost. Close this window and start again.');
    }
  };

  ws.onerror = (err) => {
    console.error('[Voice] WebSocket error:', err);
    setStatus('Connection error — check console');
  };

  // Keepalive ping every 30s
  const pingInterval = setInterval(() => {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'ping' }));
    } else {
      clearInterval(pingInterval);
    }
  }, 30000);
}

/**
 * Handle messages from the server.
 */
function handleServerMessage(msg) {
  switch (msg.type) {
    case 'status':
      // The server is ready before the answer has been played to the end
      if (msg.state === 'listening' && player) break;
      setState(msg.state);
      if (msg.state === 'listening' && lastError) setStatus(lastError);
      break;

    case 'transcription':
      addTranscript('user', msg.text);
      break;

    case 'response':
      addTranscript('assistant', msg.text);
      break;

    case 'audio':
      playAudio(msg.data, msg.format || 'mp3');
      break;

    case 'error':
      lastError = `Error: ${msg.message}`;
      setState('listening');
      setStatus(lastError);
      break;

    case 'pong':
      break;
  }
}

/**
 * Start recording audio from the microphone.
 */
async function startRecording() {
  if (isRecording || callState !== 'listening') return;
  released = false;
  lastError = '';

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        sampleRate: 16000,
      }
    });

    if (released || callState !== 'listening') {
      stream.getTracks().forEach(t => t.stop());
      return;
    }

    audioChunks = [];
    mediaRecorder = new MediaRecorder(stream, {
      mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : 'audio/webm',
    });

    mediaRecorder.ondataavailable = (e) => {
      if (e.data.size > 0) audioChunks.push(e.data);
    };

    mediaRecorder.onstop = () => {
      // Stop all tracks
      stream.getTracks().forEach(t => t.stop());

      if (audioChunks.length === 0) return;

      const blob = new Blob(audioChunks, { type: 'audio/webm' });
      sendAudio(blob);
    };

    mediaRecorder.start(100); // Collect in 100ms chunks
    isRecording = true;
    setStatus('Recording... release to send');
    document.getElementById('voice-talk-btn')?.classList.add('recording');
    document.getElementById('voice-orb')?.classList.add('recording');
  } catch (err) {
    console.error('[Voice] Mic access error:', err);
    setStatus('Microphone access denied — check browser permissions');
  }
}

/**
 * Stop recording and send audio to server.
 */
function stopRecording() {
  released = true;
  if (!isRecording || !mediaRecorder) return;

  isRecording = false;
  mediaRecorder.stop();
  document.getElementById('voice-talk-btn')?.classList.remove('recording');
  document.getElementById('voice-orb')?.classList.remove('recording');
}

/**
 * Send recorded audio blob to server via WebSocket.
 */
async function sendAudio(blob) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;

  const reader = new FileReader();
  reader.onload = () => {
    const base64 = reader.result.split(',')[1];
    ws.send(JSON.stringify({ type: 'audio', data: base64 }));
  };
  reader.readAsDataURL(blob);
}

/**
 * Play received audio from server.
 */
function playAudio(base64Data, format) {
  const audio = new Audio(`data:audio/${format};base64,${base64Data}`);
  player = audio;
  const done = (problem) => {
    if (player !== audio) return;
    player = null;
    setState('listening');
    if (problem) setStatus(problem);
  };
  setState('speaking');
  audio.onended = () => done();
  audio.onerror = () => done('The answer could not be played');
  audio.play().catch((err) => {
    console.error('[Voice] Playback:', err);
    done('The browser blocked the sound. Click anywhere and try again.');
  });
}

/**
 * Add a line to the conversation transcript.
 */
function addTranscript(role, text) {
  const el = document.getElementById('voice-transcript');
  if (!el) return;

  const line = document.createElement('div');
  line.className = `voice-transcript-line ${role}`;
  line.innerHTML = `<span class="voice-transcript-role">${role === 'user' ? 'You' : 'Assistant'}</span> ${escapeHtml(text)}`;
  el.appendChild(line);
  el.scrollTop = el.scrollHeight;
}

/**
 * Update the call state and UI.
 */
function setState(newState) {
  callState = newState;
  const orb = document.getElementById('voice-orb');
  if (orb) {
    orb.className = 'voice-orb';
    if (newState !== 'idle') orb.classList.add(newState);
  }

  const statusMap = {
    idle: 'Disconnected',
    connecting: 'Connecting...',
    listening: 'Listening — Hold Space or mic to speak',
    thinking: 'Processing...',
    speaking: 'Speaking...',
  };
  if (statusMap[newState]) setStatus(statusMap[newState]);

  // Disable talk button when not listening
  const btn = document.getElementById('voice-talk-btn');
  if (btn) btn.disabled = newState !== 'listening';
}

/**
 * Update status text.
 */
function setStatus(text) {
  const el = document.getElementById('voice-status');
  if (el) el.textContent = text;
}

/**
 * End the voice call and clean up.
 */
function endCall() {
  if (isRecording && mediaRecorder) {
    mediaRecorder.stop();
    isRecording = false;
  }

  if (ws) {
    ws.close();
    ws = null;
  }

  callState = 'idle';
  lastError = '';
  if (player) {
    const audio = player;
    player = null;
    audio.pause();
  }

  if (overlay) {
    overlay.remove();
    overlay = null;
  }
}

// Export for use from other modules
export { endCall };
