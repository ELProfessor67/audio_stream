
import connectDB from "@/db/connectDB";
import { NextResponse } from "next/server";
import playlistModel from "@/models/playlist";
import mongoose from "mongoose";
import { uploadCover, DEFAULT_COVER } from "@/utils/coverUpload";
import { claimFromSiblings, mergeIntoPlaylist } from "@/utils/playlistFolders";
import { resolveMedia } from "@/utils/mediaUrl";

// POST /api/v1/noauth/folder
// Upserts one album folder inside a DJ's playlist. The folder _id is the HGC
// album id, so approving or editing that album updates the same folder.
//
// Body:
// {
//   playlistId : string — DJ playlist ObjectId (required)
//   _id        : string — album ObjectId, stored as the folder id (required)
//   name       : string — album title (required)
//   cover      : string — remote URL or base64 (optional)
//   coverEx    : string — extension when cover is base64 (optional)
//   songs      : string[] — when present, replaces the folder's track list
// }
export const POST = connectDB(async function (req) {
    try {
        const { playlistId, _id, name, cover, coverEx, songs } = await req.json();

        if (!playlistId || !_id || !name) {
            return NextResponse.json({
                success: false,
                message: "playlistId, _id and name are required",
            }, { status: 400 });
        }

        if (!mongoose.Types.ObjectId.isValid(playlistId) || !mongoose.Types.ObjectId.isValid(_id)) {
            return NextResponse.json({ success: false, message: "invalid id" }, { status: 400 });
        }

        const playlist = await playlistModel.findById(playlistId);
        if (!playlist) {
            return NextResponse.json({ success: false, message: "playlist not found" }, { status: 404 });
        }

        let coverPath = null;
        if (cover) {
            try {
                coverPath = (await uploadCover(cover, name, coverEx || "jpg")) || DEFAULT_COVER;
            } catch (err) {
                // A missing cover must not block the album from reaching the DJ panel.
                console.error("[noauth/folder] cover upload failed:", err?.message);
            }
        }

        const songIds = Array.isArray(songs)
            ? songs.filter((id) => mongoose.Types.ObjectId.isValid(id)).map(String)
            : null;

        let folder = playlist.folders.id(_id);
        if (!folder) {
            playlist.folders.push({
                _id: new mongoose.Types.ObjectId(_id),
                name,
                cover: coverPath || DEFAULT_COVER,
                songs: songIds || [],
            });
            folder = playlist.folders.id(_id) || playlist.folders[playlist.folders.length - 1];
        } else {
            folder.name = name;
            if (coverPath) folder.cover = coverPath;
            if (songIds) folder.songs = songIds;
        }

        if (songIds) {
            mergeIntoPlaylist(playlist, songIds);
            claimFromSiblings(playlist, songIds, folder._id);
        }

        await playlist.save();

        return NextResponse.json({
            success: true,
            message: "Folder saved",
            folder: {
                _id: String(folder._id),
                name: folder.name,
                cover: resolveMedia(folder.cover),
            },
        });
    } catch (err) {
        return NextResponse.json({ success: false, message: err.message }, { status: 500 });
    }
});
