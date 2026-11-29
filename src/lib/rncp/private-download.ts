import type { SupabaseClient } from "@supabase/supabase-js";

// The first request preserves the existing link contract. Following the link
// enters the same authenticated route again, including after a permission change.
export async function privateDownload(request: Request, client: SupabaseClient, file: {bucket_id: string; object_path: string; original_name: string}, field: "url" | "signedUrl") {
  const url = new URL(request.url);
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (url.searchParams.get("content") !== "1") {
    url.searchParams.set("content","1");
    return Response.json({[field]:url.pathname+url.search, expiresIn:0},{headers});
  }
  const result = await client.storage.from(file.bucket_id).download(file.object_path);
  if (result.error || !result.data) return Response.json({error:"Archivo no disponible."},{status:503,headers});
  const disposition = ["true","1"].includes(url.searchParams.get("download") ?? "") ? "attachment" : "inline";
  return new Response(result.data,{headers:{...headers,"Content-Type":result.data.type || "application/octet-stream",
    "Content-Disposition":disposition+"; filename*=UTF-8''"+encodeURIComponent(file.original_name).replace(/'/g,"%27"),"Content-Security-Policy":"sandbox"}});
}
