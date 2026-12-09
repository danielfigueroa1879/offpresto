/** Uso diario: formulario corto → Word listo, sin IA. */
import { useEffect, useState, type FormEvent } from "react";
import { Link, useParams } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { api, downloadUrl } from "../lib/api";
import { isActive, useAuth } from "../lib/auth";
import { applyFormat, isValidRut, type FormatKey } from "../../shared/formatters";

interface Field { name: string; label: string; type: string; format: FormatKey | null; help: string | null; required: boolean; sort_order: number }

export default function Generate() {
  const { templateId } = useParams();
  const { sub } = useAuth();
  const [tpl, setTpl] = useState<{ name: string; area_id: string; requires_format_review: boolean } | null>(null);
  const [fields, setFields] = useState<Field[]>([]);
  const [raw, setRaw] = useState<Record<string, string>>({});
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const [{ data: t }, { data: f }, { data: o }] = await Promise.all([
        supabase.from("templates").select("name, area_id, requires_format_review").eq("id", templateId!).single(),
        supabase.from("template_fields").select("*").eq("template_id", templateId!).order("sort_order"),
        supabase.from("offices").select("fixed_data").maybeSingle(),
      ]);
      setTpl(t);
      setFields((f ?? []) as Field[]);
      // Prefill con datos fijos de la oficina
      const fixed = (o?.fixed_data ?? {}) as Record<string, string>;
      setRaw(Object.fromEntries((f ?? []).filter((x) => fixed[x.name]).map((x) => [x.name, fixed[x.name]])));
    })();
  }, [templateId]);

  const formatted = (f: Field) => applyFormat(f.format, raw[f.name] ?? "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    const badRut = fields.find((f) => f.type === "rut" && raw[f.name] && !isValidRut(raw[f.name]));
    if (badRut && !confirm(`El RUT de "${badRut.label}" no parece válido. ¿Generar de todas formas?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const values = Object.fromEntries(fields.map((f) => [f.name, formatted(f)]));
      const r = await api<{ url: string }>("/api/documents/generate", { body: { template_id: templateId, values, title: title || undefined } });
      downloadUrl(r.url);
      setMsg("Documento generado y guardado en su historial.");
    } catch (err) {
      setMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!tpl) return <p className="muted">Cargando…</p>;
  const active = isActive(sub);
  return (
    <form className="card narrow" onSubmit={submit}>
      <p><Link to={`/areas/${tpl.area_id}`}>← Volver</Link></p>
      <h1>{tpl.name}</h1>
      {tpl.requires_format_review && <div className="banner warn">Plantilla creada desde PDF: revise el formato del documento generado.</div>}
      {!active && <div className="banner warn">Su suscripción no está activa: no puede generar documentos. <Link to="/plan">Renovar</Link></div>}
      {fields.map((f) => (
        <label key={f.name}>
          {f.label}{f.required && " *"}
          <Input field={f} value={raw[f.name] ?? ""} onChange={(v) => setRaw({ ...raw, [f.name]: v })} />
          {f.help && <span className="muted small">{f.help}</span>}
          {f.format && f.format !== "libre" && raw[f.name] && <span className="preview">Quedará: <b>{formatted(f)}</b></span>}
        </label>
      ))}
      <label>Nombre del archivo (opcional)<input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={tpl.name} /></label>
      <button className="primary big" disabled={!active || busy}>{busy ? "Generando…" : "Descargar Word"}</button>
      {msg && <p className="note">{msg}</p>}
    </form>
  );
}

function Input({ field, value, onChange }: { field: Field; value: string; onChange: (v: string) => void }) {
  const common = { value, required: field.required, onChange: (e: { target: { value: string } }) => onChange(e.target.value) };
  if (field.type === "parrafo") return <textarea rows={6} {...common} />;
  if (field.type === "fecha" && field.format && field.format.startsWith("fecha")) return <input type="date" {...common} />;
  if (field.type === "hora" && field.format && field.format.startsWith("hora")) return <input type="time" {...common} />;
  if (field.type === "monto" && field.format && field.format.startsWith("monto")) return <input inputMode="numeric" placeholder="Ej. 15000000" {...common} />;
  if (field.type === "rut") return <input placeholder="12.345.678-9" {...common} />;
  return <input {...common} />;
}
