import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET(request: Request, { params }: { params: Promise<{ fileId: string }> }) {
  const { fileId } = await params;
  const headers = new Headers({
    "Cache-Control": "private, no-store, max-age=0",
    "Vary": "Cookie, Authorization",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  });
  const unavailable = () => new Response(null, { status: 404, headers });
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(fileId)) return unavailable();

  const client = await createClient();
  const { data: file, error } = await client.from("file_objects")
    .select("bucket_id,object_path,preview_path,original_name,mime_type")
    .eq("id", fileId).eq("resource_type", "process_organization_chart")
    .is("deleted_at", null).maybeSingle();
  if (error || !file || file.bucket_id !== "integraq-private") return unavailable();

  const query = new URL(request.url).searchParams;
  const preview = query.get("preview") === "1";
  const path = preview ? file.preview_path : file.object_path;
  if (!path) return unavailable();
  const { data, error: readError } = await client.storage.from(file.bucket_id).download(path);
  if (readError || !data) return unavailable();
  const type = data.type || (preview ? "application/octet-stream" : file.mime_type) || "application/octet-stream";
  const inline = ["application/pdf", "image/jpeg", "image/webp", "image/png"].includes(type) && query.get("download") !== "1";
  headers.set("Content-Type", type);
  headers.set("Content-Disposition", `${inline ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(file.original_name).replace(/['()*]/g, c => "%" + c.charCodeAt(0).toString(16))}`);
  return new Response(data, { headers });
}
