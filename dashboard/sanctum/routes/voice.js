/**
 * Voice calls over a WebSocket (optional, off until SPEECH_BASE_URL is set).
 *
 * Browser mic → speech-to-text → Claude → text-to-speech → browser speaker.
 * The speech server must offer the OpenAI audio API (/audio/transcriptions, /audio/speech).
 *
 * Messages are JSON:
 *   Client → Server: { type: "audio", data: "<base64 webm/opus>" } | { type: "ping" }
 *   Server → Client: { type: "transcription" | "response", text } | { type: "audio", data, format }
 *                    { type: "status", state: "listening|thinking|speaking" }
 *                    { type: "error", message } | { type: "pong" }
 */

import { Router } from 'express';
import Anthropic from '@anthropic-ai/sdk';
import { WebSocketServer } from 'ws';
import { SPEECH_BASE_URL } from '../lib/env.js';
import { readSessionCookie, requireAuth } from '../middleware/auth.js';

const router = Router();

const VOICE_MODEL = process.env.VOICE_MODEL || 'claude-sonnet-5-5';
const STT_MODEL = process.env.SPEECH_STT_MODEL || 'whisper-1';
const TTS_MODEL = process.env.SPEECH_TTS_MODEL || 'tts-1';
const TTS_VOICE = process.env.SPEECH_TTS_VOICE || 'alloy';
const MAX_MESSAGE_BYTES = 15 * 1024 * 1024; // several minutes of opus audio as base64
const MAX_HISTORY = 20;

const SYSTEM_PROMPT = `You are a helpful AI assistant in a live voice conversation.

- Keep answers short: 1 to 3 sentences. This is voice, not text.
- Be conversational and natural. No markdown, bullet points or code blocks.
- Don't read out URLs or file paths. Describe things instead.
- For complex topics, give the key point first, then offer to go into detail.
- Use simple, clear language. Avoid jargon unless the user uses it first.
- Be direct and confident.`;

const isConfigured = () => Boolean(SPEECH_BASE_URL);

// ─── WebSocket ──────────────────────────────────────────

/** Browsers send the page's origin. Another site must not open a call with your cookie. */
export function isSameOrigin(origin, host) {
  try { return new URL(origin).host === host; } catch { return false; }
}

function refuse(socket, status) {
  socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
}

export function attachVoiceWebSocket(server, isValidSession) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  server.on('upgrade', (request, socket, head) => {
    socket.on('error', () => socket.destroy());
    if ((request.url || '').split('?')[0] !== '/api/voice/call') return refuse(socket, '404 Not Found');
    if (!isSameOrigin(request.headers.origin, request.headers.host)) return refuse(socket, '403 Forbidden');
    if (!isValidSession(readSessionCookie(request.headers.cookie))) return refuse(socket, '401 Unauthorized');
    if (!isConfigured()) return refuse(socket, '503 Service Unavailable');
    wss.handleUpgrade(request, socket, head, (ws) => wss.emit('connection', ws, request));
  });

  wss.on('connection', (ws) => {
    const history = [];
    let busy = false;

    ws.on('message', async (data) => {
      let msg;
      try { msg = JSON.parse(data.toString()); } catch { return send(ws, { type: 'error', message: 'Invalid message format' }); }
      if (msg?.type === 'ping') return send(ws, { type: 'pong' });
      if (msg?.type !== 'audio' || typeof msg.data !== 'string' || busy) return;
      busy = true;
      try {
        await answer(ws, msg.data, history);
      } catch (err) {
        console.error('[voice]', err.message);
        send(ws, { type: 'error', message: err.publicMessage || 'Something went wrong. Please try again.' });
      } finally {
        busy = false;
        send(ws, { type: 'status', state: 'listening' });
      }
    });
    ws.on('error', (err) => console.error('[voice] WebSocket:', err.message));
    send(ws, { type: 'status', state: 'listening' });
  });

  return wss;
}

function send(ws, message) {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

async function answer(ws, base64Audio, history) {
  send(ws, { type: 'status', state: 'thinking' });
  const heard = (await transcribe(Buffer.from(base64Audio, 'base64'))).trim();
  if (!heard) return;
  send(ws, { type: 'transcription', text: heard });

  const reply = await askClaude([...history, { role: 'user', content: heard }]);
  // Stored together, so a failed call can't leave a question without an answer behind.
  history.push({ role: 'user', content: heard }, { role: 'assistant', content: reply });
  while (history.length > MAX_HISTORY) history.splice(0, 2);
  send(ws, { type: 'response', text: reply });

  send(ws, { type: 'status', state: 'speaking' });
  const audio = await synthesize(reply);
  if (audio) send(ws, { type: 'audio', data: audio.toString('base64'), format: 'mp3' });
}

const failure = (publicMessage, detail) => Object.assign(new Error(`${publicMessage} ${detail}`), { publicMessage });

// ─── Claude ─────────────────────────────────────────────

let client = null;

async function askClaude(messages) {
  client ||= new Anthropic({ timeout: 60_000, maxRetries: 1 });
  let response;
  try {
    response = await client.beta.messages.create({
      model: VOICE_MODEL,
      // Thinking counts towards this limit; the prompt keeps the spoken answer short.
      max_tokens: 4096,
      output_config: { effort: 'low' },
      system: SYSTEM_PROMPT,
      messages,
      // If the model declines for a safety category, let the API retry on another one.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw failure('Claude sign-in failed. Check ANTHROPIC_API_KEY.', '');
    throw failure('Claude could not answer.', err.message);
  }
  if (response.stop_reason === 'refusal') return "Sorry, I can't help with that.";
  const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw failure('Claude sent an empty answer.', `stop_reason: ${response.stop_reason}`);
  return text;
}

// ─── Speech Server ──────────────────────────────────────

async function speechRequest(path, init, timeout) {
  const headers = { ...init.headers };
  if (process.env.SPEECH_API_KEY) headers.Authorization = `Bearer ${process.env.SPEECH_API_KEY}`;
  let res;
  try {
    res = await fetch(`${SPEECH_BASE_URL}${path}`, { method: 'POST', ...init, headers, signal: AbortSignal.timeout(timeout) });
  } catch (err) {
    throw failure('The speech server did not answer.', err.message);
  }
  if (!res.ok) throw failure('The speech server reported an error.', `${path} ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`);
  return res;
}

async function transcribe(audio) {
  const body = new FormData();
  body.append('file', new Blob([audio], { type: 'audio/webm' }), 'audio.webm');
  body.append('model', STT_MODEL);
  const res = await speechRequest('/audio/transcriptions', { body }, 30_000);
  return (await res.json()).text || '';
}

/** Speech for the reply, or null: the text was sent already, so a failure here isn't fatal. */
async function synthesize(input) {
  try {
    const res = await speechRequest('/audio/speech', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: TTS_MODEL, input, voice: TTS_VOICE, response_format: 'mp3' }),
    }, 60_000);
    return Buffer.from(await res.arrayBuffer());
  } catch (err) {
    console.error('[voice]', err.message);
    return null;
  }
}

router.get('/voice/status', requireAuth, (req, res) => {
  res.json({ available: isConfigured(), model: VOICE_MODEL });
});

export default router;
