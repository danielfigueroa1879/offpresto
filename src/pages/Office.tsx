import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { supabase } from "../lib/supabase";
import { useAuth } from "../lib/auth";
import { sanitizeFieldName } from "../../shared/fieldname";

interface OfficeRow { id: string; name: string; institution: string | null; position: string | null; fixed_data: Record<string, string> }
interface AreaRow { id: string; name: string; description: string | null; templates: { count: number }[] }

const SUGGESTED = ["Denuncias", "Escritos notariales", "Documentos personales", "Estudio"];

export default function Office() {
  const { session } = useAuth();
  const uid = session!.user.id;
  const [office, setOffice] = useState<OfficeRow | null>(null);
  const [editing, setEditing] = useState(false);
  const [areas, setAreas] = useState<AreaRow[]>([]);
  const [newArea, setNewArea] = useState("");
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const { data: o } = await supabase.from("offices").select("*").maybeSingle();
    setOffice(o as OfficeRow | null);
    if (o) {
      const { data: a } = await supabase.from("areas").select("id, name, description, templates(count)").order("sort_order").order("created_at");
      setAreas((a ?? []) as AreaRow[]);
    }
    setLoaded(true);
  }
  useEffect(() => { load(); }, []);

  async function addArea(name: string) {
    if (!office || !name.trim()) return;
    const { error } = await supabase.from("areas").insert({ user_id: uid, office_id: office.id, name: name.trim(), sort_order: areas.length });
    if (error) alert(error.code === "23505" ? "Ya existe un área con ese nombre" : error.message);
    setNewArea("");
    load();
  }

  async function renameArea(a: AreaRow) {
    const name = prompt("Nuevo nombre del área", a.name);
    if (name?.trim()) { await supabase.from("areas").update({ name: name.trim() }).eq("id", a.id); load(); }
  }

  async function deleteArea(a: AreaRow) {
    if (!confirm(`¿Eliminar el área "${a.name}" y sus ${a.templates[0]?.count ?? 0} plantillas? No se puede deshacer.`)) return;
    await supabase.from("areas").delete().eq("id", a.id);
    load();
  }

  if (!loaded) return <p className="muted">Cargando…</p>;
  if (!office || editing) return <OfficeForm office={office} uid={uid} onSaved={() => { setEditing(false); load(); }} />;

  return (
    <div>
      <div className="row between">
        <div>
          <h1>{office.name}</h1>
          <p className="muted">{[office.position, office.institution].filter(Boolean).join(" · ")}</p>
        </div>
        <button onClick={() => setEditing(true)}>Editar oficina</button>
      </div>

      <h2>Áreas</h2>
      <div className="grid">
        {areas.map((a) => (
          <div key={a.id} className="card area">
            <Link to={`/areas/${a.id}`}><h3>{a.name}</h3></Link>
            <p className="muted">{a.templates[0]?.count ?? 0} plantillas</p>
            <div className="row small">
              <button className="link" onClick={() => renameArea(a)}>Renombrar</button>
              <button className="link danger" onClick={() => deleteArea(a)}>Eliminar</button>
            </div>
          </div>
        ))}
        <form className="card area new" onSubmit={(e) => { e.preventDefault(); addArea(newArea); }}>
          <input placeholder="Nueva área (ej. Denuncias)" value={newArea} onChange={(e) => setNewArea(e.target.value)} />
          <button className="primary" disabled={!newArea.trim()}>Agregar área</button>
          {!areas.length && (
            <div className="chips">
              {SUGGESTED.map((s) => <button type="button" key={s} onClick={() => addArea(s)}>+ {s}</button>)}
            </div>
          )}
        </form>
      </div>
    </div>
  );
}

function OfficeForm({ office, uid, onSaved }: { office: OfficeRow | null; uid: string; onSaved: () => void }) {
  const [name, setName] = useState(office?.name ?? "");
  const [institution, setInstitution] = useState(office?.institution ?? "");
  const [position, setPosition] = useState(office?.position ?? "");
  const [fixed, setFixed] = useState<Array<[string, string]>>(Object.entries(office?.fixed_data ?? {}));
  const [err, setErr] = useState<string | null>(null);

  async function save(e: FormEvent) {
    e.preventDefault();
    const fixed_data = Object.fromEntries(fixed.filter(([k]) => k.trim()).map(([k, v]) => [sanitizeFieldName(k), v]));
    const row = { user_id: uid, name, institution, position, fixed_data };
    const { error } = office
      ? await supabase.from("offices").update(row).eq("id", office.id)
      : await supabase.from("offices").insert(row);
    if (error) setErr(error.message);
    else onSaved();
  }

  return (
    <form className="card narrow" onSubmit={save}>
      <h1>{office ? "Editar oficina" : "Configure su oficina"}</h1>
      <label>Nombre de la oficina<input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Oficina de Partes 1ª Comisaría" /></label>
      <label>Institución<input value={institution} onChange={(e) => setInstitution(e.target.value)} /></label>
      <label>Cargo<input value={position} onChange={(e) => setPosition(e.target.value)} /></label>
      <h3>Datos fijos reutilizables</h3>
      <p className="muted small">Se completan solos en los formularios cuando el nombre del campo coincide (ej. <code>nombre_firmante</code>, <code>unidad</code>, <code>comuna</code>).</p>
      {fixed.map(([k, v], i) => (
        <div className="row" key={i}>
          <input placeholder="campo" value={k} onChange={(e) => setFixed(fixed.map((f, j) => (j === i ? [e.target.value, f[1]] : f)))} />
          <input placeholder="valor" value={v} onChange={(e) => setFixed(fixed.map((f, j) => (j === i ? [f[0], e.target.value] : f)))} />
          <button type="button" className="link danger" onClick={() => setFixed(fixed.filter((_, j) => j !== i))}>Quitar</button>
        </div>
      ))}
      <button type="button" onClick={() => setFixed([...fixed, ["", ""]])}>+ Agregar dato fijo</button>
      <button className="primary">Guardar oficina</button>
      {err && <p className="error">{err}</p>}
    </form>
  );
}
