import connectDB from "@/db/connectDB";
import { NextResponse } from "next/server";
import playlistModel from "@/models/playlist";
import songModel from "@/models/song";
import { isAbsoluteUrl, resolveMedia } from "@/utils/mediaUrl";
import { HGC_SOURCE } from "@/utils/hgcLibrary";

/*
  GET /api/v1/noauth/artist-uploads?artist=<name>

  Read-only. Lists the music that was uploaded for one artist through this DJ
  panel, so HGC Radio can offer it on the artist's website account. Nothing in
  the panel is changed.

  Returns two views, because uploads are organised both ways:
    albums    — songs grouped by their "album" field
    playlists — panel playlists the artist's songs were put in

  Left out on purpose:
    - songs that came FROM HGC Radio (stored as full http(s) URLs — panel
      uploads are "/upload/..." paths) and playlists with source "hgc", so the
      website never re-imports its own albums
    - temporary playlists and ad tracks
*/

const MAX_SONGS = 3000;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const isUnknown = (s) => !s || /^unk(n)?own$/i.test(String(s).trim());

const songOut = (s) => ({
  _id: String(s._id),
  title: s.title,
  artist: s.artist,
  album: isUnknown(s.album) ? "" : s.album,
  duration: s.duration || 0,
  audio: resolveMedia(s.audio),
  cover: resolveMedia(s.cover),
  createdAt: s.createdAt,
});

export const GET = connectDB(async function (req) {
  const artist = (new URL(req.url).searchParams.get("artist") || "").trim();
  if (artist.length < 3 || artist.length > 80) {
    return NextResponse.json({ success: false, message: "artist (3-80 characters) is required" }, { status: 400 });
  }
  const rx = new RegExp(escapeRegex(artist), "i");

  const songs = (
    await songModel
      .find({ artist: rx, isAds: { $ne: true } })
      .sort({ createdAt: 1 })
      .limit(MAX_SONGS)
      .lean()
  ).filter((s) => !isAbsoluteUrl(s.audio));

  // ── albums: by the song's album field ──
  const byAlbum = new Map();
  for (const s of songs) {
    if (isUnknown(s.album)) continue;
    const key = String(s.album).trim().toLowerCase();
    if (!byAlbum.has(key)) byAlbum.set(key, { title: String(s.album).trim(), songs: [] });
    byAlbum.get(key).songs.push(s);
  }
  const albums = [...byAlbum.entries()].map(([key, a]) => ({
    key: `album:${key}`,
    type: "album",
    title: a.title,
    artist: a.songs[0].artist,
    cover: resolveMedia(a.songs.find((s) => s.cover)?.cover) || null,
    createdAt: a.songs[0].createdAt,
    songs: a.songs.map(songOut),
  }));

  // ── playlists that hold the artist's songs ──
  const songIds = new Set(songs.map((s) => String(s._id)));
  const pls = await playlistModel
    .find({
      isTemp: { $ne: true },
      source: { $ne: HGC_SOURCE },
      $or: [{ artist: rx }, { songs: { $in: [...songIds] } }],
    })
    .populate("songs")
    .lean();
  const playlists = pls
    .map((p) => {
      const own = (p.songs || []).filter((s) => s && songIds.has(String(s._id)));
      return {
        key: `playlist:${p._id}`,
        type: "playlist",
        title: p.album || p.title,
        artist: p.artist || own[0]?.artist || artist,
        cover: resolveMedia(p.cover) || resolveMedia(own.find((s) => s.cover)?.cover) || null,
        createdAt: p.createdAt,
        otherSongs: (p.songs || []).length - own.length, // tracks by other artists, not offered
        songs: own.map(songOut),
      };
    })
    .filter((p) => p.songs.length);

  return NextResponse.json(
    {
      success: true,
      artist,
      songCount: songs.length,
      looseSongs: songs.filter((s) => isUnknown(s.album)).length,
      albums,
      playlists,
    },
    { headers: { "Cache-Control": "no-store" } }
  );
});
