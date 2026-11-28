import { RoomServiceClient } from 'livekit-server-sdk';
import { NextResponse } from 'next/server';

/*
  GET /api/v1/noauth/room-listeners?room=<stationId>

  Read-only: who is listening in a station's LiveKit room right now. Used by the
  HGC Radio website backend to count live-show listening hours for the BMI
  license, so the LiveKit secret never has to leave this panel.

  Returns only what a count needs — no identities, names or tokens:
    { room, count, listeners: [{ sid, joinedAt, kind }] }
  joinedAt is Unix seconds; kind is "listener" or "caller".

  Not listeners, so left out: the DJ ("admin" / "admin-<id>"), the tone bot and
  the monitoring probe. Changes nothing in the room.
*/

const NOT_LISTENERS = (id = '') =>
  id === 'admin' ||
  id.startsWith('admin-') ||
  id === 'tone-player-bot' ||
  id.startsWith('synthetic-listener');

let client;
const roomService = () => {
  if (!client) {
    const url = (process.env.LIVEKIT_URL || '').replace(/^wss:\/\//, 'https://').replace(/^ws:\/\//, 'http://');
    if (!url || !process.env.LIVEKIT_API_KEY || !process.env.LIVEKIT_API_SECRET) return null;
    client = new RoomServiceClient(url, process.env.LIVEKIT_API_KEY, process.env.LIVEKIT_API_SECRET);
  }
  return client;
};

export async function GET(request) {
  const room = new URL(request.url).searchParams.get('room')?.split('?')[0];
  if (!room || !/^[A-Za-z0-9_-]{1,64}$/.test(room)) {
    return NextResponse.json({ success: false, message: 'room is required' }, { status: 400 });
  }

  const svc = roomService();
  if (!svc) {
    return NextResponse.json({ success: false, message: 'LiveKit is not configured' }, { status: 503 });
  }

  try {
    const participants = await svc.listParticipants(room);
    const listeners = participants
      .filter((p) => !NOT_LISTENERS(p.identity))
      .map((p) => ({
        sid: p.sid,
        joinedAt: Number(p.joinedAt || 0),
        kind: p.identity?.startsWith('call-') ? 'caller' : 'listener',
      }));
    return NextResponse.json(
      { success: true, room, count: listeners.length, listeners },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    // A room that does not exist yet simply has nobody in it
    if (/not found|does not exist/i.test(error?.message || '') || error?.status === 404 || error?.code === 'not_found') {
      return NextResponse.json({ success: true, room, count: 0, listeners: [] }, { headers: { 'Cache-Control': 'no-store' } });
    }
    console.error('[room-listeners]', error?.message || error);
    return NextResponse.json({ success: false, message: 'LiveKit request failed' }, { status: 502 });
  }
}
