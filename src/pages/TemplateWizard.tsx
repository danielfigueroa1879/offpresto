/**
 * Flujo 2 — Creación de plantillas con fidelidad de formato.
 * preguntas → fuente (Word / PDF / sin documento) → ¿ocultar datos? → IA (solo señala campos)
 * → revisión campo por campo → PRUEBA obligatoria (local + servidor) → guardada → ¿más modelos?
 */
import { useMemo, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { api, ApiError, DOCX_MIME, runAiJob, uploadToR2 } from "../lib/api";
import {
  anonymize, buildDocx, deanonymize, extractDocument, FIELD_TYPES, markDocx, sanitizeFieldName, validateTemplate,
  type DraftParagraph, type ExtractedDocument, type FieldProposal, type FieldType, type PseudonymEntry, type ValidationReport,
} from "../../shared/docx-engine";
import { detectFormat, FORMAT_LABELS, type FormatKey } from "../../shared/formatters";
import DiffReport from "../components/DiffReport";

type Step = "preguntas" | "fuente" | "privacidad" | "analizando" | "revision" | "guardada";
type Source = "docx" | "pdf" | "ia";

interface Answers { tipo_documento: string; uso: string; firmante: string; detalles: string }

interface ReviewField {
  key: string;
  literal: string;
  name: string;
  label: string;
  type: FieldType;
  format: FormatKey;
  help: string;
  required: boolean;
}

interface AiField { texto_literal: string; nombre_campo: string; tipo: FieldType; etiqueta: string; descripcion: string }
interface DraftResult { hoja: "carta" | "oficio"; fuente: string; tamano_pt: number; parrafos: DraftParagraph[]; campos: AiField[] }

export default function TemplateWizard() {
  const { areaId } = useParams();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("preguntas");
  const [name, setName] = useState("");
  const [answers, setAnswers] = useState<Answers>({ tipo_documento: "", uso: "", firmante: "", detalles: "" });
  const [source, setSource] = useState<Source>("docx");
  const [pdfAccepted, setPdfAccepted] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [original, setOriginal] = useState<Uint8Array | null>(null);
  const [extracted, setExtracted] = useState<ExtractedDocument | null>(null);
  const [hide, setHide] = useState<boolean | null>(null);
  const [manualNames, setManualNames] = useState("");
  const [manualAddresses, setManualAddresses] = useState("");
  const [draftId, setDraftId] = useState<string | null>(null);
  const [fields, setFields] = useState<ReviewField[]>([]);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [busy, setBusy] = useState(false);

  // --------------------------------------------------- Paso: subir Word
  async function onWord(f: File | null) {
    setFile(f);
    setError(null);
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".docx")) {
      setError("Suba el archivo Word original en formato .docx (si tiene .doc, ábralo en Word y use Guardar como → .docx).");
      return;
    }
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      setExtracted(extractDocument(bytes));
      setOriginal(bytes);
    } catch {
      setError("No se pudo leer el documento. ¿Está dañado o protegido con contraseña?");
    }
  }

  // --------------------------------------------------- Paso: IA
  async function analyze() {
    setStep("analizando");
    setError(null);
    try {
      if (source === "docx") {
        const up = await uploadToR2("draft_original", new Blob([original! as BlobPart], { type: DOCX_MIME }), DOCX_MIME);
        setDraftId(up.draftId!);
        let promptText = extracted!.promptText;
        let entries: PseudonymEntry[] = [];
        if (hide) {
          const manual = [
            ...lines(manualNames).map((value) => ({ value, kind: "nombre" as const })),
            ...lines(manualAddresses).map((value) => ({ value, kind: "domicilio" as const })),
          ];
          const a = anonymize(promptText, manual);
          promptText = a.text;
          entries = a.entries;
        }
        setProgress("La IA está identificando los datos variables (no reescribe su documento)…");
        const r = await runAiJob<{ campos: AiField[] }>("analizar_docx", { answers, prompt_text: promptText });
        setFields(toReview(r.campos.map((c) => ({ ...c, texto_literal: deanonymize(c.texto_literal, entries) }))));
      } else {
        let jobKind = "borrador_ia";
        let input: Record<string, unknown> = { answers };
        let id: string | undefined;
        if (source === "pdf") {
          const up = await uploadToR2("draft_pdf", file!, "application/pdf");
          id = up.draftId;
          jobKind = "transcribir_pdf";
          input = { answers, pdf_key: up.key };
        }
        setProgress(source === "pdf" ? "Transcribiendo el PDF…" : "La IA está redactando un borrador…");
        const r = await runAiJob<DraftResult>(jobKind, input);
        const bytes = buildDocx(r.parrafos, { fuente: r.fuente, tamano_pt: r.tamano_pt, hoja: r.hoja });
        const up = await uploadToR2("draft_original", new Blob([bytes as BlobPart], { type: DOCX_MIME }), DOCX_MIME, id);
        setDraftId(up.draftId!);
        setOriginal(bytes);
        setExtracted(extractDocument(bytes));
        setFields(toReview(r.campos));
      }
      setStep("revision");
    } catch (e) {
      setError((e as Error).message);
      setStep(source === "docx" ? "privacidad" : "fuente");
    }
  }

  // --------------------------------------------------- Vista previa del marcado (en vivo)
  const preview = useMemo(() => {
    if (!original || step !== "revision") return null;
    try {
      return markDocx(original, fields.map(toProposal));
    } catch (e) {
      return { error: (e as Error).message } as const;
    }
  }, [original, fields, step]);

  // --------------------------------------------------- Prueba + guardado
  async function testAndSave() {
    if (!original || !draftId || !preview || "error" in preview) return;
    setBusy(true);
    setError(null);
    setReport(null);
    try {
      const dup = duplicateNames(fields);
      if (dup) throw new Error(`El nombre "${dup}" está repetido con textos distintos. Use nombres diferentes.`);
      // 1) Prueba local inmediata
      const local = validateTemplate(original, preview.bytes, preview.originalValues, preview.delimiters);
      setReport(local);
      if (!local.identical) return; // NO se guarda

      // 2) Subida de la plantilla marcada y validación definitiva en el servidor
      await uploadToR2("draft_marked", new Blob([preview.bytes as BlobPart], { type: DOCX_MIME }), DOCX_MIME, draftId);
      const used = fields.filter((f) => (preview.occurrences[f.name] ?? 0) > 0);
      const unique = [...new Map(used.map((f) => [f.name, f])).values()];
      const res = await api<{ template_id: string; report: ValidationReport }>("/api/templates", {
        body: {
          area_id: areaId, draft_id: draftId, name: name.trim() || answers.tipo_documento,
          doc_type: answers.tipo_documento, usage_notes: answers.uso, signer: answers.firmante,
          source, requires_format_review: source === "pdf",
          delimiters: preview.delimiters,
          fields: unique.map((f) => ({
            name: f.name, label: f.label, type: f.type, format: f.format, help: f.help, required: f.required,
            occurrences: preview.occurrences[f.name], original_value: preview.originalValues[f.name],
          })),
        },
      });
      setReport(res.report);
      setStep("guardada");
    } catch (e) {
      if (e instanceof ApiError && (e.data as { report?: ValidationReport })?.report) {
        setReport((e.data as { report: ValidationReport }).report);
      }
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function reset() {
    setStep("preguntas"); setName(""); setFile(null); setOriginal(null); setExtracted(null); setHide(null);
    setFields([]); setReport(null); setDraftId(null); setError(null); setPdfAccepted(false);
  }

  // =================================================== Render
  return (
    <div className="wizard">
      <p><Link to={`/areas/${areaId}`}>← Volver al área</Link></p>
      <h1>Crear plantilla desde mi documento</h1>
      <ol className="steps">
        {["preguntas", "fuente", "privacidad", "revision", "guardada"].map((s, i) => (
          <li key={s} className={s === step ? "on" : ""}>{i + 1}. {{ preguntas: "Preguntas", fuente: "Documento", privacidad: "Privacidad", revision: "Revisión y prueba", guardada: "Lista" }[s]}</li>
        ))}
      </ol>
      {error && <div className="banner warn">{error}</div>}

      {step === "preguntas" && (
        <form className="card" onSubmit={(e) => { e.preventDefault(); setStep("fuente"); }}>
          <label>¿Qué tipo de documento es?<input required value={answers.tipo_documento} placeholder="Ej. Denuncia por robo con violencia, Promesa de compraventa, Oficio" onChange={(e) => setAnswers({ ...answers, tipo_documento: e.target.value })} /></label>
          <label>¿Para qué lo usa?<textarea value={answers.uso} onChange={(e) => setAnswers({ ...answers, uso: e.target.value })} /></label>
          <label>¿Quién lo firma?<input value={answers.firmante} onChange={(e) => setAnswers({ ...answers, firmante: e.target.value })} /></label>
          <label>Nombre de la plantilla<input value={name} placeholder={answers.tipo_documento} onChange={(e) => setName(e.target.value)} /></label>
          <button className="primary">Continuar</button>
        </form>
      )}

      {step === "fuente" && (
        <div className="card">
          <h3>¿Tiene un documento de ejemplo?</h3>
          <div className="row">
            <label className="radio"><input type="radio" checked={source === "docx"} onChange={() => setSource("docx")} /> Sí, en Word (.docx) — recomendado</label>
            <label className="radio"><input type="radio" checked={source === "pdf"} onChange={() => setSource("pdf")} /> Sí, pero solo en PDF</label>
            <label className="radio"><input type="radio" checked={source === "ia"} onChange={() => setSource("ia")} /> No, que la IA redacte un borrador</label>
          </div>

          {source === "docx" && (
            <>
              <label>Suba su documento real (oficio, resolución, promesa, poder, denuncia…)
                <input type="file" accept=".docx" onChange={(e) => onWord(e.target.files?.[0] ?? null)} />
              </label>
              {extracted && <p className="muted small">Leído: {extracted.paragraphs.length} párrafos (cuerpo, tablas, encabezados y pies).</p>}
              <button className="primary" disabled={!original} onClick={() => setStep("privacidad")}>Continuar</button>
            </>
          )}

          {source === "pdf" && (
            <>
              <div className="banner warn">
                <b>Desde un PDF no se puede garantizar el formato.</b> Para que la plantilla sea idéntica, suba el Word (.docx) original.
                Como alternativa, podemos transcribir el PDF a un Word nuevo; la plantilla quedará marcada como
                <i> "requiere revisión de formato"</i>.
              </div>
              <label className="check"><input type="checkbox" checked={pdfAccepted} onChange={(e) => setPdfAccepted(e.target.checked)} /> Entiendo y quiero continuar con el PDF</label>
              <input type="file" accept="application/pdf" disabled={!pdfAccepted} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
              <button className="primary" disabled={!pdfAccepted || !file} onClick={analyze}>Transcribir PDF</button>
            </>
          )}

          {source === "ia" && (
            <>
              <label>Cuente lo esencial del documento (partes, estructura, cláusulas que siempre lleva…)
                <textarea rows={5} value={answers.detalles} onChange={(e) => setAnswers({ ...answers, detalles: e.target.value })} />
              </label>
              <button className="primary" onClick={analyze}>Redactar borrador</button>
            </>
          )}
        </div>
      )}

      {step === "privacidad" && (
        <div className="card">
          <h3>¿Desea ocultar los datos reales antes del análisis?</h3>
          <p className="muted">Si elige "Sí", los RUT, correos y teléfonos se reemplazan automáticamente por datos ficticios
            <b> en su navegador</b>, antes de enviar el texto a la IA. Agregue también nombres y domicilios a ocultar.</p>
          <div className="row">
            <button className={hide === true ? "primary" : ""} onClick={() => setHide(true)}>Sí, ocultar</button>
            <button className={hide === false ? "primary" : ""} onClick={() => setHide(false)}>No, continuar</button>
          </div>
          {hide && (
            <div className="grid two">
              <label>Nombres a ocultar (uno por línea)<textarea rows={4} value={manualNames} onChange={(e) => setManualNames(e.target.value)} /></label>
              <label>Domicilios a ocultar (uno por línea)<textarea rows={4} value={manualAddresses} onChange={(e) => setManualAddresses(e.target.value)} /></label>
            </div>
          )}
          <button className="primary" disabled={hide === null} onClick={analyze}>Analizar documento</button>
        </div>
      )}

      {step === "analizando" && <div className="card center"><div className="spinner" /><p>{progress}</p></div>}

      {step === "revision" && extracted && (
        <div className="review">
          <div className="card">
            <h3>Revise campo por campo</h3>
            <p className="muted small">Confirme, renombre, agregue o quite campos. Solo cambia lo marcado; todo lo demás queda idéntico al original.</p>
            <table className="fields">
              <thead><tr><th>Texto en el documento</th><th>Campo</th><th>Etiqueta</th><th>Tipo</th><th>Formato</th><th>Veces</th><th></th></tr></thead>
              <tbody>
                {fields.map((f) => {
                  const n = preview && !("error" in preview) ? preview.occurrences[f.name] ?? 0 : 0;
                  return (
                    <tr key={f.key} className={n === 0 ? "missing" : ""}>
                      <td className="literal">{f.literal}</td>
                      <td><input value={f.name} onChange={(e) => update(f.key, { name: sanitizeFieldName(e.target.value) })} /></td>
                      <td><input value={f.label} onChange={(e) => update(f.key, { label: e.target.value })} /></td>
                      <td>
                        <select value={f.type} onChange={(e) => update(f.key, { type: e.target.value as FieldType, format: detectFormat(e.target.value, f.literal) })}>
                          {FIELD_TYPES.map((t) => <option key={t}>{t}</option>)}
                        </select>
                      </td>
                      <td>
                        <select value={f.format} onChange={(e) => update(f.key, { format: e.target.value as FormatKey })}>
                          {Object.entries(FORMAT_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                        </select>
                      </td>
                      <td>{n}</td>
                      <td><button className="link danger" onClick={() => setFields(fields.filter((x) => x.key !== f.key))}>Quitar</button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <AddField onAdd={(literal, nm) => setFields([...fields, ...toReview([{ texto_literal: literal, nombre_campo: nm, tipo: "texto", etiqueta: nm, descripcion: "" }])])} />
            {preview && "error" in preview && <p className="error">{preview.error}</p>}
            {preview && !("error" in preview) && preview.warnings.length > 0 && (
              <ul className="warnings">{preview.warnings.map((w, i) => <li key={i}>⚠ {w.message} {w.location && <span className="muted">({w.location})</span>}</li>)}</ul>
            )}
            <button className="primary big" disabled={busy || !fields.length} onClick={testAndSave}>
              {busy ? "Probando…" : "Probar y guardar plantilla"}
            </button>
            {report && <DiffReport report={report} />}
          </div>

          <div className="card doc-preview">
            <h3>Vista del texto</h3>
            {extracted.paragraphs.map((p, i) => (
              <p key={i} className="para"><span className="muted small">{p.partLabel !== "Cuerpo del documento" ? `[${p.partLabel}] ` : ""}</span>{highlight(p.text, fields)}</p>
            ))}
          </div>
        </div>
      )}

      {step === "guardada" && (
        <div className="card center">
          <h2>✔ Plantilla guardada</h2>
          {report && <p className="muted">Prueba superada: {report.checkedParagraphs} párrafos y {report.checkedCharacters} caracteres idénticos al original.</p>}
          <h3>¿Tiene más modelos?</h3>
          <div className="row center">
            <button className="primary" onClick={reset}>Sí, crear otra plantilla</button>
            <button onClick={() => navigate(`/areas/${areaId}`)}>No, ir a uso diario</button>
          </div>
        </div>
      )}
    </div>
  );

  function update(key: string, patch: Partial<ReviewField>) {
    setFields((fs) => fs.map((f) => (f.key === key ? { ...f, ...patch } : f)));
  }
}

function AddField({ onAdd }: { onAdd: (literal: string, name: string) => void }) {
  const [literal, setLiteral] = useState("");
  const [nm, setNm] = useState("");
  return (
    <div className="row add-field">
      <input placeholder="Texto exacto a convertir en campo (cópielo de la vista)" value={literal} onChange={(e) => setLiteral(e.target.value)} />
      <input placeholder="nombre_campo" value={nm} onChange={(e) => setNm(sanitizeFieldName(e.target.value))} />
      <button disabled={!literal || !nm} onClick={() => { onAdd(literal, nm); setLiteral(""); setNm(""); }}>+ Agregar campo</button>
    </div>
  );
}

// ------------------------------------------------------------------ helpers
let seq = 0;
function toReview(campos: AiField[]): ReviewField[] {
  return campos.map((c) => ({
    key: `f${++seq}`,
    literal: c.texto_literal,
    name: sanitizeFieldName(c.nombre_campo),
    label: c.etiqueta || c.nombre_campo,
    type: c.tipo,
    format: detectFormat(c.tipo, c.texto_literal),
    help: c.descripcion ?? "",
    required: true,
  }));
}

const toProposal = (f: ReviewField): FieldProposal => ({ texto_literal: f.literal, nombre_campo: f.name, tipo: f.type });

const lines = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean);

function duplicateNames(fields: ReviewField[]): string | null {
  const seen = new Map<string, string>();
  for (const f of fields) {
    if (seen.has(f.name) && seen.get(f.name) !== f.literal) return f.name;
    seen.set(f.name, f.literal);
  }
  return null;
}

function highlight(text: string, fields: ReviewField[]) {
  const lits = fields.map((f) => f.literal).filter(Boolean).sort((a, b) => b.length - a.length);
  if (!lits.length) return text;
  const re = new RegExp(`(${lits.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`, "g");
  return text.split(re).map((part, i) => (lits.includes(part) ? <mark key={i}>{part}</mark> : part));
}
