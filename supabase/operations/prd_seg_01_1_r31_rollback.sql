begin;

drop policy seg01_r31_chart_bytes on storage.objects;
drop policy seg01_r31_chart_metadata on public.file_objects;
drop function integraq_private.chart_object_visible(text,text);
drop function integraq_private.document_chart_scope(text,uuid);
drop index public.seg01_r31_chart_original, public.seg01_r31_chart_preview;

commit;
