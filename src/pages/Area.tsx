import { useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { api, downloadUrl } from "../lib/api";
import { isActive, useAuth } from "../lib/auth";

interface TemplateRow {
  id: string; name: string; doc_type: string | null; source: string; requires_format_review: boolean;
  created_at: string; template_fields: { count: number }[];
}

export default function Area() {
  const { areaId } = useParams();
  const { sub } = useAuth();
  const [area, setArea] = useState<{ name: string } | null>(null);
  const [templates, setTemplates] = useState<TemplateRow[]>([]);

  async function load() {
    const [{ data: a }, { data: t }] = await Promise.all([
      supabase.from("areas").select("name").eq("id", areaId!).single(),
      supabase.from("templates").select("id, name, doc_type, source, requires_format_review, created_at, template_fields(count)")
        .eq("area_id", areaId!).order("name"),
    ]);
    setArea(a);
    setTemplates((t ?? []) as TemplateRow[]);
  }
  useEffect(() => { load(); }, [areaId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function remove(t: TemplateRow) {
    if (!confirm(`¿Eliminar la plantilla "${t.name}"?`)) return;
    await supabase.from("templates").delete().eq("id", t.id);
    load();
  }

  async function download(t: TemplateRow, type: "template" | "template_original") {
    const { url } = await api<{ url: string }>(`/api/files/download?type=${type}&id=${t.id}`);
    downloadUrl(url);
  }

  const active = isActive(sub);
  return (
    <div>
      <p><Link to="/">← Mi oficina</Link></p>
      <div className="row between">
        <h1>{area?.name}</h1>
        {active
          ? <Link className="button primary" to={`/areas/${areaId}/nueva-plantilla`}>Crear plantilla desde mi documento</Link>
          : <span className="muted">Renueve su suscripción para crear plantillas</span>}
      </div>
      <table>
        <thead><tr><th>Plantilla</th><th>Tipo</th><th>Campos</th><th></th></tr></thead>
        <tbody>
          {templates.map((t) => (
            <tr key={t.id}>
              <td>
                <b>{t.name}</b>
                {t.requires_format_review && <span className="badge warn" title="Creada desde PDF">requiere revisión de formato</span>}
              </td>
              <td>{t.doc_type}</td>
              <td>{t.template_fields[0]?.count ?? 0}</td>
              <td className="actions">
                {active ? <Link className="button primary" to={`/plantillas/${t.id}/generar`}>Usar</Link> : <button disabled>Usar</button>}
                <button className="link" onClick={() => download(t, "template_original")}>Original</button>
                <button className="link" onClick={() => download(t, "template")}>Plantilla</button>
                <button className="link danger" onClick={() => remove(t)}>Eliminar</button>
              </td>
            </tr>
          ))}
          {!templates.length && <tr><td colSpan={4} className="muted">Aún no hay plantillas en esta área.</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
