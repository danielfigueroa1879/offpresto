import { Link } from "react-router-dom";

/** Texto base: debe ser revisado por un abogado antes de publicar. */
export default function Privacy() {
  return (
    <div className="content narrow">
      <h1>Política de privacidad (borrador)</h1>
      <p>OffPresto trata datos personales conforme a la Ley N° 19.628 y la Ley N° 21.719.</p>
      <ul>
        <li><b>Finalidad:</b> prestar el servicio de creación de plantillas y generación de documentos de cada usuario.</li>
        <li><b>Aislamiento:</b> cada cuenta solo accede a su propia información (políticas de seguridad a nivel de fila en la base de datos y archivos privados con enlaces temporales).</li>
        <li><b>Minimización:</b> al crear plantillas puede ocultar nombres, RUT y domicilios antes de que el texto se analice con IA. Los valores originales usados en la prueba de fidelidad no se almacenan.</li>
        <li><b>IA:</b> solo se usa al crear una plantilla; los documentos del uso diario se generan sin IA.</li>
        <li><b>Derechos:</b> acceso, rectificación, supresión, oposición y portabilidad, solicitándolos al responsable del servicio.</li>
        <li><b>Conservación:</b> los archivos temporales de creación de plantillas se eliminan automáticamente; el historial lo puede borrar el propio usuario.</li>
      </ul>
      <Link to="/">Volver</Link>
    </div>
  );
}
