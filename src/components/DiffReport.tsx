import type { ValidationReport } from "../../shared/docx-engine/types";

const KIND: Record<string, string> = {
  texto: "Texto", formato: "Formato", estructura: "Estructura / posición", archivo: "Imagen o recurso",
};

/** Muestra EXACTAMENTE qué cambió cuando la prueba de fidelidad falla. */
export default function DiffReport({ report }: { report: ValidationReport }) {
  if (report.identical) {
    return (
      <div className="banner ok">
        ✔ Prueba de fidelidad superada: el documento de prueba es idéntico al original
        ({report.checkedParagraphs} párrafos, {report.checkedCharacters} caracteres, {report.checkedParts} partes internas).
      </div>
    );
  }
  return (
    <div className="banner warn">
      <b>✖ El documento de prueba NO es idéntico al original. La plantilla no se guardó.</b>
      <table className="diffs">
        <thead><tr><th>Tipo</th><th>Dónde</th><th>Qué cambió</th><th>Original</th><th>Prueba</th></tr></thead>
        <tbody>
          {report.diffs.map((d, i) => (
            <tr key={i}>
              <td>{KIND[d.kind]}</td>
              <td>{d.location}</td>
              <td>{d.message}</td>
              <td><code>{d.expected}</code></td>
              <td><code>{d.actual}</code></td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small">Sugerencia: si un campo mezcla formatos (parte en negrita y parte normal), divídalo en dos campos o quítelo.</p>
    </div>
  );
}
