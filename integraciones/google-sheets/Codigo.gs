/**
 * La Tanda Miranda: recibe las solicitudes de index.html y form.html
 * y las guarda como filas en una hoja de Google Sheets.
 *
 * Instalación (detalle en el README, sección "Conectar a Google Sheets"):
 *   1. script.google.com > Nuevo proyecto > pega este archivo.
 *   2. Ejecuta la función `instalar` y autoriza. Crea la hoja en tu Drive.
 *   3. Implementar > Nueva implementación > Aplicación web.
 *      Ejecutar como: Yo.  Quién tiene acceso: Cualquier usuario.
 *   4. Copia la URL que termina en /exec y ponla en WEBHOOK_URL.
 *
 * El script solo agrega filas: ningún visitante puede leer la hoja.
 */

var NOMBRE_ARCHIVO = "Solicitudes Tanda Miranda";
var NOMBRE_HOJA = "Solicitudes";
var ZONA = "America/Mexico_City";
var ORIGENES = ["landing-tanda-miranda", "form-html-prestamo-pasos"];
var MAX_BYTES = 20000;
var MAX_TEXTO = 500;

// [encabezado, ruta en el JSON, tipo]
var COLUMNAS = [
  ["Folio", "_folio", "texto"],
  ["Recibido", "_recibido", "fecha"],
  ["Origen", "origen", "texto"],
  ["Nombre", "nombre", "texto"],
  ["Apellido paterno", "apellidoPaterno", "texto"],
  ["Apellido materno", "apellidoMaterno", "texto"],
  ["Teléfono", "telefono", "texto"],
  ["Correo", "correo", "texto"],
  ["Entidad de nacimiento", "entidadNacimiento", "texto"],
  ["Fecha de nacimiento", "fechaNacimiento", "texto"],
  ["Escolaridad", "escolaridad", "texto"],
  ["Dependientes", "dependientes", "texto"],
  ["Ingresos", "ingresos", "numero"],
  ["Gastos", "gastos", "numero"],
  ["Otros ingresos", "otrosIngresos", "texto"],
  ["Empresa", "empresa", "texto"],
  ["Producto", "producto", "texto"],
  ["Monto", "monto", "numero"],
  ["Plazo (meses)", "plazo", "numero"],
  ["Uso", "uso", "texto"],
  ["Domicilio", "domicilio", "texto"],
  ["Antigüedad en domicilio", "antiguedadDomicilio", "texto"],
  ["Estado", "direccion.estado", "texto"],
  ["Ciudad", "direccion.ciudad", "texto"],
  ["C.P.", "direccion.cp", "texto"],
  ["Colonia", "direccion.colonia", "texto"],
  ["Calle", "direccion.calle", "texto"],
  ["Número", "direccion.numero", "texto"],
  ["Aceptó aviso de privacidad", "avisoPrivacidad", "si_no"],
  ["Página", "paginaUrl", "texto"],
  ["Enviado (navegador)", "enviadoEn", "texto"]
];

/** Ejecútala una vez, a mano. Si ya hay una hoja, no crea otra. */
function instalar() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty("HOJA_ID");
  var libro;
  if (id) {
    libro = SpreadsheetApp.openById(id);
  } else {
    libro = SpreadsheetApp.create(NOMBRE_ARCHIVO);
    libro.setSpreadsheetTimeZone(ZONA);
    var hoja = libro.getSheets()[0];
    hoja.setName(NOMBRE_HOJA);
    hoja.getRange(1, 1, 1, COLUMNAS.length)
      .setValues([COLUMNAS.map(function (c) { return c[0]; })])
      .setFontWeight("bold").setBackground("#0F1D41").setFontColor("#FFFFFF");
    hoja.setFrozenRows(1);
    props.setProperty("HOJA_ID", libro.getId());
  }
  Logger.log("Hoja de solicitudes: " + libro.getUrl());
}

/** Abrir la URL /exec en el navegador sirve para comprobar que está activa. */
function doGet() {
  var lista = !!PropertiesService.getScriptProperties().getProperty("HOJA_ID");
  return responder({ ok: lista, servicio: "solicitudes-tanda-miranda" });
}

function doPost(e) {
  try {
    var cuerpo = e && e.postData && e.postData.contents;
    if (!cuerpo || cuerpo.length > MAX_BYTES) return responder({ ok: false, error: "solicitud_invalida" });

    var datos;
    try { datos = JSON.parse(cuerpo); } catch (err) { return responder({ ok: false, error: "solicitud_invalida" }); }
    if (!esValida(datos)) return responder({ ok: false, error: "datos_incompletos" });
    if (!pasaTurnstile(datos.captchaToken)) return responder({ ok: false, error: "verificacion_fallida" });

    return responder({ ok: true, folio: guardar(datos) });
  } catch (err) {
    console.error(err); // Visible en Apps Script > Ejecuciones.
    return responder({ ok: false, error: "error_interno" });
  }
}

function esValida(d) {
  if (!d || typeof d !== "object") return false;
  return ORIGENES.indexOf(d.origen) !== -1 &&
    String(d.nombre || "").trim() !== "" &&
    String(d.telefono || "").replace(/\D/g, "").length >= 10;
}

/** Solo verifica si existe la propiedad del script TURNSTILE_SECRET_KEY. */
function pasaTurnstile(token) {
  var secreto = PropertiesService.getScriptProperties().getProperty("TURNSTILE_SECRET_KEY");
  if (!secreto) return true;
  if (!token) return false;
  var r = UrlFetchApp.fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "post",
    payload: { secret: secreto, response: String(token) },
    muteHttpExceptions: true
  });
  return JSON.parse(r.getContentText()).success === true;
}

function guardar(datos) {
  var candado = LockService.getScriptLock();
  candado.waitLock(20000);
  try {
    // Un reintento idéntico en 10 minutos devuelve el mismo folio, sin otra fila.
    var cache = CacheService.getScriptCache();
    var clave = huella(datos);
    var previo = cache.get(clave);
    if (previo) return previo;

    var props = PropertiesService.getScriptProperties();
    var id = props.getProperty("HOJA_ID");
    if (!id) throw new Error("Falta ejecutar la función instalar.");
    var hoja = SpreadsheetApp.openById(id).getSheetByName(NOMBRE_HOJA);
    if (!hoja) throw new Error("No existe la pestaña " + NOMBRE_HOJA + ".");

    var ahora = new Date();
    var n = Number(props.getProperty("CONSECUTIVO") || 0) + 1;
    var folio = "TM-" + Utilities.formatDate(ahora, ZONA, "yyyy") + "-" + ("000000" + n).slice(-6);
    datos._folio = folio;
    datos._recibido = ahora;

    hoja.appendRow(COLUMNAS.map(function (c) { return celda(leer(datos, c[1]), c[2]); }));
    SpreadsheetApp.flush();
    props.setProperty("CONSECUTIVO", String(n));
    cache.put(clave, folio, 600);
    return folio;
  } finally {
    candado.releaseLock();
  }
}

function leer(obj, ruta) {
  return ruta.split(".").reduce(function (o, k) { return o === null || o === undefined ? "" : o[k]; }, obj);
}

function celda(valor, tipo) {
  if (tipo === "fecha") return valor;
  if (tipo === "si_no") return valor === true ? "Sí" : "No";
  var t = valor === null || valor === undefined || typeof valor === "object" ? "" : String(valor).trim().slice(0, MAX_TEXTO);
  if (t === "") return "";
  if (tipo === "numero" && /^\$?\s?\d[\d,]*(\.\d+)?$/.test(t)) return Number(t.replace(/[$,\s]/g, "")); // "$18,000" > 18000
  // El apóstrofo obliga a Sheets a tratarlo como texto: conserva los ceros
  // iniciales (C.P. 06700) e impide que alguien inyecte una fórmula.
  return "'" + t;
}

function huella(datos) {
  var copia = JSON.parse(JSON.stringify(datos));
  delete copia.enviadoEn;
  delete copia.captchaToken;
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(copia), Utilities.Charset.UTF_8);
  return Utilities.base64Encode(bytes);
}

function responder(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}
