import { cookies } from "next/headers";
import { resolveSession, SESSION_COOKIE } from "@/server/auth/core";
import { getMessageMedia } from "@/server/services/conversations";
import { toAppError } from "@/server/errors";

export const dynamic = "force-dynamic";

const INLINE = /^(image\/(png|jpeg|gif|webp)|audio\/|video\/|application\/pdf$)/;

/** Arquivo de uma mídia da conversa (somente para quem pode ver a conversa). Suporta Range (áudio/vídeo no celular). */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await resolveSession((await cookies()).get(SESSION_COOKIE)?.value);
  if (!ctx) return new Response("Sessão expirada. Entre novamente.", { status: 401 });
  const { id } = await params;
  try {
    const { file, name } = await getMessageMedia(ctx, id);
    const total = file.size_bytes;
    const inline = INLINE.test(file.mime_type);
    const download = new URL(req.url).searchParams.has("baixar");
    const safeName = (name || "arquivo").replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 120) || "arquivo";
    const headers: Record<string, string> = {
      "Content-Type": file.mime_type, "Accept-Ranges": "bytes", ETag: `"${file.sha256}"`,
      "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; sandbox",
      "Content-Disposition": `${inline && !download ? "inline" : "attachment"}; filename="${encodeURIComponent(safeName)}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
    };
    const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
    if (range && (range[1] || range[2])) {
      let start = range[1] ? Number(range[1]) : total - Number(range[2]);
      let end = range[1] && range[2] ? Number(range[2]) : total - 1;
      start = Math.max(0, start); end = Math.min(end, total - 1);
      if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${total}` } });
      return new Response(new Uint8Array(file.content.subarray(start, end + 1)), { status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": String(end - start + 1) } });
    }
    return new Response(new Uint8Array(file.content), { headers: { ...headers, "Content-Length": String(total) } });
  } catch (e) {
    const err = toAppError(e);
    const status = err.code === "NOT_FOUND" ? 404 : err.code === "FORBIDDEN" ? 403 : err.code === "INTEGRATION" ? 503 : 400;
    return new Response(err.message, { status, headers: { "Content-Type": "text/plain; charset=utf-8" } });
  }
}
