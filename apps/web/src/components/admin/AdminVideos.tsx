"use client";

import { useEffect, useState } from "react";
import { AlertCircle, CheckCircle2, Eye, ImageIcon, Loader2, Pencil, Trash2, Upload, Video as VideoIcon } from "lucide-react";
import PlayerModal from "@/components/PlayerModal";
import { api } from "@/lib/api";
import { AdminVideo } from "@/types";

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : "Something went wrong");

const labelClass = "text-[10px] font-bold uppercase tracking-widest text-gray-400";
const inputClass =
    "w-full bg-white border border-gray-200 px-4 py-3 text-sm text-gray-900 placeholder:text-gray-300 focus:outline-none focus:border-gray-900 transition-colors";
const primaryButton =
    "bg-gray-900 text-white px-6 py-3 text-[10px] font-bold uppercase tracking-widest hover:bg-gray-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed";
const quietButton =
    "border border-gray-200 text-gray-600 px-6 py-3 text-[10px] font-bold uppercase tracking-widest hover:border-gray-900 hover:text-gray-900 transition-colors disabled:opacity-40";

// PUT the file straight to S3 with real upload progress (fetch cannot report it)
function putToS3(url: string, file: File, contentType: string, onProgress: (percent: number) => void) {
    return new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", url);
        xhr.setRequestHeader("Content-Type", contentType);
        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100));
        };
        xhr.onload = () =>
            xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`S3 rejected the upload (${xhr.status})`));
        xhr.onerror = () => reject(new Error("The upload to S3 failed. Check your connection and try again."));
        xhr.send(file);
    });
}

type UploadState =
    | { phase: "idle" }
    | { phase: "uploading"; progress: number }
    | { phase: "done" }
    | { phase: "error"; message: string };

export default function AdminVideos({ appToken, userEmail }: { appToken: string; userEmail?: string }) {
    const [videos, setVideos] = useState<AdminVideo[] | null>(null);
    const [listError, setListError] = useState<string | null>(null);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [previewing, setPreviewing] = useState<AdminVideo | null>(null);

    const [file, setFile] = useState<File | null>(null);
    const [title, setTitle] = useState("");
    const [upload, setUpload] = useState<UploadState>({ phase: "idle" });

    // Bumping this reloads the list
    const [reloadCount, setReloadCount] = useState(0);

    useEffect(() => {
        let cancelled = false;

        api<AdminVideo[]>("/admin/videos", appToken)
            .then((list) => {
                if (cancelled) return;
                setVideos(list);
                setListError(null);
            })
            .catch((err: unknown) => {
                if (!cancelled) setListError(errorMessage(err));
            });

        return () => {
            cancelled = true;
        };
    }, [appToken, reloadCount]);

    // While the Lambda is still transcoding something, check back every 10 seconds
    const isProcessing = videos?.some((video) => video.status === "PROCESSING") ?? false;
    useEffect(() => {
        if (!isProcessing) return;
        const timer = setInterval(() => setReloadCount((count) => count + 1), 10000);
        return () => clearInterval(timer);
    }, [isProcessing]);

    const replaceVideo = (updated: AdminVideo) =>
        setVideos((current) => current?.map((video) => (video.id === updated.id ? updated : video)) ?? null);

    const removeVideo = (id: string) => setVideos((current) => current?.filter((video) => video.id !== id) ?? null);

    const startUpload = async () => {
        if (!file) return;
        const contentType = file.type || "video/mp4";
        setUpload({ phase: "uploading", progress: 0 });

        let createdId: string | null = null;
        try {
            // 1. The API creates the video (status PROCESSING) and signs an S3 upload URL
            const { url, video } = await api<{ url: string; video: AdminVideo }>("/admin/videos/upload-url", appToken, {
                method: "POST",
                body: JSON.stringify({ filename: file.name, contentType, title }),
            });
            createdId = video.id;
            setVideos((current) => [video, ...(current ?? [])]);

            // 2. The browser uploads the file directly to S3. The Lambda picks it up from there.
            await putToS3(url, file, contentType, (progress) => setUpload({ phase: "uploading", progress }));

            setUpload({ phase: "done" });
            setFile(null);
            setTitle("");
        } catch (err) {
            // Nothing reached S3, so the placeholder row would stay "Processing" forever: remove it
            if (createdId) {
                const id = createdId;
                api(`/admin/videos/${id}`, appToken, { method: "DELETE" })
                    .then(() => removeVideo(id))
                    .catch(() => {});
            }
            setUpload({ phase: "error", message: errorMessage(err) });
        }
    };

    const togglePublished = async (video: AdminVideo) => {
        try {
            replaceVideo(
                await api<AdminVideo>(`/admin/videos/${video.id}`, appToken, {
                    method: "PATCH",
                    body: JSON.stringify({ published: !video.published }),
                })
            );
        } catch (err) {
            setListError(errorMessage(err));
        }
    };

    const deleteVideo = async (video: AdminVideo) => {
        if (!confirm(`Delete "${video.title}"? This cannot be undone.`)) return;
        try {
            await api(`/admin/videos/${video.id}`, appToken, { method: "DELETE" });
            removeVideo(video.id);
        } catch (err) {
            setListError(errorMessage(err));
        }
    };

    return (
        <section>
            <div className="flex items-baseline justify-between mb-8">
                <h2 className="text-2xl font-bold uppercase tracking-tighter text-gray-900">Videos</h2>
                {videos && <span className={labelClass}>{videos.length} total</span>}
            </div>

            {/* Upload */}
            <div className="bg-white border border-gray-100 shadow-sm p-6 mb-8">
                <p className={`${labelClass} mb-4`}>Upload a video</p>
                <div className="grid grid-cols-1 md:grid-cols-[1fr_1fr_auto] gap-4 items-end">
                    <label className="block">
                        <span className={`${labelClass} block mb-2`}>File</span>
                        <span className="flex items-center gap-3 border border-dashed border-gray-300 px-4 py-3 cursor-pointer hover:border-gray-900 transition-colors">
                            <Upload className="w-4 h-4 text-gray-400 shrink-0" />
                            <span className="text-sm text-gray-600 truncate">
                                {file ? `${file.name} (${Math.max(1, Math.round(file.size / 1024 / 1024))} MB)` : "Choose an MP4 or MOV file"}
                            </span>
                            <input
                                type="file"
                                accept="video/*"
                                className="hidden"
                                disabled={upload.phase === "uploading"}
                                onChange={(e) => {
                                    const chosen = e.target.files?.[0] ?? null;
                                    setFile(chosen);
                                    if (chosen) setTitle(chosen.name.replace(/\.[^.]+$/, ""));
                                    setUpload({ phase: "idle" });
                                    e.target.value = ""; // Allow choosing the same file again
                                }}
                            />
                        </span>
                    </label>
                    <label className="block">
                        <span className={`${labelClass} block mb-2`}>Title</span>
                        <input
                            type="text"
                            value={title}
                            onChange={(e) => setTitle(e.target.value)}
                            placeholder="Shown on the home page"
                            className={inputClass}
                        />
                    </label>
                    <button
                        onClick={startUpload}
                        disabled={!file || !title.trim() || upload.phase === "uploading"}
                        className={primaryButton}
                    >
                        {upload.phase === "uploading" ? `Uploading ${upload.progress}%` : "Upload"}
                    </button>
                </div>

                {upload.phase === "uploading" && (
                    <div className="mt-5 h-1 bg-gray-100">
                        <div className="h-full bg-gray-900 transition-all" style={{ width: `${upload.progress}%` }} />
                    </div>
                )}
                {upload.phase === "done" && (
                    <p className="mt-5 flex items-center gap-2 text-xs font-medium text-emerald-700">
                        <CheckCircle2 className="w-4 h-4" />
                        Uploaded. It shows as Processing below until transcoding finishes, usually a few minutes.
                    </p>
                )}
                {upload.phase === "error" && (
                    <p className="mt-5 flex items-center gap-2 text-xs font-medium text-red-600">
                        <AlertCircle className="w-4 h-4" />
                        {upload.message}
                    </p>
                )}
            </div>

            {listError && (
                <p className="mb-6 flex items-center gap-2 text-xs font-medium text-red-600">
                    <AlertCircle className="w-4 h-4" />
                    {listError}
                </p>
            )}

            {/* List */}
            <div className="bg-white border border-gray-100 shadow-sm divide-y divide-gray-100">
                {videos === null && !listError && (
                    <div className="py-16 flex justify-center">
                        <Loader2 className="w-6 h-6 animate-spin text-gray-300" />
                    </div>
                )}
                {videos?.length === 0 && (
                    <p className={`${labelClass} py-16 text-center`}>No videos yet. Upload the first one above.</p>
                )}
                {videos?.map((video) => (
                    <div key={video.id}>
                        <div className="flex flex-col md:flex-row md:items-center gap-4 p-4">
                            <Thumbnail url={video.thumbnailUrl} />

                            <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold uppercase tracking-tight text-gray-900 truncate">{video.title}</p>
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                    {video.status === "PROCESSING" ? (
                                        <span className="inline-flex items-center gap-1.5 text-[9px] font-bold uppercase tracking-widest text-amber-700 bg-amber-50 border border-amber-100 px-2 py-1">
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                            Processing
                                        </span>
                                    ) : (
                                        <span className="text-[9px] font-bold uppercase tracking-widest text-emerald-700 bg-emerald-50 border border-emerald-100 px-2 py-1">
                                            Ready
                                        </span>
                                    )}
                                    {video.qualities.map((quality) => (
                                        <span key={quality} className="text-[9px] font-bold uppercase tracking-widest text-gray-400 border border-gray-100 px-2 py-1">
                                            {quality}
                                        </span>
                                    ))}
                                    <span className="text-[9px] font-bold uppercase tracking-widest text-gray-300 tabular-nums">
                                        {new Date(video.createdAt).toLocaleDateString()}
                                    </span>
                                </div>
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                                <button
                                    role="switch"
                                    aria-checked={video.published}
                                    onClick={() => togglePublished(video)}
                                    className={`px-4 py-2 text-[9px] font-bold uppercase tracking-widest border transition-colors ${
                                        video.published
                                            ? "bg-gray-900 text-white border-gray-900 hover:bg-gray-700"
                                            : "bg-white text-gray-500 border-gray-200 hover:border-gray-900 hover:text-gray-900"
                                    }`}
                                >
                                    {video.published ? "Published" : "Hidden"}
                                </button>
                                <IconButton
                                    label="Preview"
                                    disabled={video.status !== "READY"}
                                    onClick={() => setPreviewing(video)}
                                >
                                    <Eye className="w-4 h-4" />
                                </IconButton>
                                <IconButton label="Edit" onClick={() => setEditingId(editingId === video.id ? null : video.id)}>
                                    <Pencil className="w-4 h-4" />
                                </IconButton>
                                <IconButton label="Delete" danger onClick={() => deleteVideo(video)}>
                                    <Trash2 className="w-4 h-4" />
                                </IconButton>
                            </div>
                        </div>

                        {editingId === video.id && (
                            <VideoEditor
                                video={video}
                                appToken={appToken}
                                onSaved={(updated) => {
                                    replaceVideo(updated);
                                    setEditingId(null);
                                }}
                                onCancel={() => setEditingId(null)}
                            />
                        )}
                    </div>
                ))}
            </div>

            {previewing && (
                <PlayerModal
                    key={previewing.id}
                    video={previewing}
                    appToken={appToken}
                    userEmail={userEmail}
                    onClose={() => setPreviewing(null)}
                    onAuthError={() => {
                        setPreviewing(null);
                        setListError("Your session has expired. Sign out and sign in again.");
                    }}
                />
            )}
        </section>
    );
}

function Thumbnail({ url }: { url: string | null }) {
    const [failed, setFailed] = useState(false);

    return (
        <div className="w-full md:w-32 aspect-video bg-gray-100 shrink-0 overflow-hidden flex items-center justify-center">
            {url && !failed ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={url} alt="" onError={() => setFailed(true)} className="w-full h-full object-cover" />
            ) : (
                <VideoIcon className="w-5 h-5 text-gray-300" />
            )}
        </div>
    );
}

function IconButton({
    label,
    danger,
    disabled,
    onClick,
    children,
}: {
    label: string;
    danger?: boolean;
    disabled?: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            aria-label={label}
            title={label}
            disabled={disabled}
            onClick={onClick}
            className={`w-9 h-9 flex items-center justify-center border border-gray-200 text-gray-500 transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${
                danger ? "hover:border-red-200 hover:bg-red-50 hover:text-red-600" : "hover:border-gray-900 hover:text-gray-900"
            }`}
        >
            {children}
        </button>
    );
}

function VideoEditor({
    video,
    appToken,
    onSaved,
    onCancel,
}: {
    video: AdminVideo;
    appToken: string;
    onSaved: (video: AdminVideo) => void;
    onCancel: () => void;
}) {
    const [title, setTitle] = useState(video.title);
    const [description, setDescription] = useState(video.description ?? "");
    // A newly uploaded thumbnail: `key` is what gets saved, `previewUrl` is only for showing it here
    const [newThumbnail, setNewThumbnail] = useState<{ key: string; previewUrl: string } | null>(null);
    const [busy, setBusy] = useState<"idle" | "image" | "saving">("idle");
    const [error, setError] = useState<string | null>(null);

    const uploadThumbnail = async (image: File) => {
        setBusy("image");
        setError(null);
        try {
            const form = new FormData();
            form.append("file", image);
            const { key, imageUrl } = await api<{ key: string; imageUrl: string }>("/admin/upload-image", appToken, {
                method: "POST",
                body: form,
            });
            setNewThumbnail({ key, previewUrl: imageUrl });
        } catch (err) {
            setError(errorMessage(err));
        } finally {
            setBusy("idle");
        }
    };

    const save = async () => {
        setBusy("saving");
        setError(null);
        try {
            onSaved(
                await api<AdminVideo>(`/admin/videos/${video.id}`, appToken, {
                    method: "PATCH",
                    body: JSON.stringify({
                        title,
                        description,
                        ...(newThumbnail ? { thumbnailUrl: newThumbnail.key } : {}),
                    }),
                })
            );
        } catch (err) {
            setError(errorMessage(err));
            setBusy("idle");
        }
    };

    return (
        <div className="bg-gray-50 border-t border-gray-100 p-6 grid grid-cols-1 md:grid-cols-[1fr_220px] gap-6">
            <div className="space-y-4">
                <label className="block">
                    <span className={`${labelClass} block mb-2`}>Title</span>
                    <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} className={inputClass} />
                </label>
                <label className="block">
                    <span className={`${labelClass} block mb-2`}>Description (Markdown)</span>
                    <textarea
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        rows={5}
                        placeholder="Shown under the player"
                        className={`${inputClass} resize-y leading-relaxed`}
                    />
                </label>
            </div>

            <div>
                <span className={`${labelClass} block mb-2`}>Thumbnail</span>
                <Thumbnail key={newThumbnail?.previewUrl ?? video.thumbnailUrl} url={newThumbnail?.previewUrl ?? video.thumbnailUrl} />
                <label className={`${quietButton} mt-3 inline-flex items-center gap-2 cursor-pointer !px-4 !py-2`}>
                    {busy === "image" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ImageIcon className="w-3.5 h-3.5" />}
                    {busy === "image" ? "Uploading" : "Change image"}
                    <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        disabled={busy !== "idle"}
                        onChange={(e) => {
                            const image = e.target.files?.[0];
                            if (image) uploadThumbnail(image);
                            e.target.value = "";
                        }}
                    />
                </label>
            </div>

            <div className="md:col-span-2 flex flex-wrap items-center gap-3">
                <button onClick={save} disabled={busy !== "idle" || !title.trim()} className={primaryButton}>
                    {busy === "saving" ? "Saving" : "Save changes"}
                </button>
                <button onClick={onCancel} disabled={busy === "saving"} className={quietButton}>
                    Cancel
                </button>
                {error && (
                    <span className="flex items-center gap-2 text-xs font-medium text-red-600">
                        <AlertCircle className="w-4 h-4" />
                        {error}
                    </span>
                )}
            </div>
        </div>
    );
}
