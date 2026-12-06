export const externalCalendarsEn = {
  "extcal.title": "Imported calendars",
  "extcal.lead":
    "Busy times from your own Google or Apple calendar block online booking. Only the times are copied, never titles or places.",
  "extcal.empty": "No calendar imported.",
  "extcal.add": "Import calendar",
  "extcal.label": "Name",
  "extcal.labelHint": "Shown on the calendar instead of the event title, for example “Personal”.",
  "extcal.url": "Calendar address (iCal)",
  "extcal.urlHint": "Starts with https:// or webcal://. Treat it like a password.",
  "extcal.howGoogle":
    "Google Calendar: Settings › your calendar › Integrate calendar › Secret address in iCal format.",
  "extcal.howApple":
    "Apple Calendar (iCloud): share the calendar as a public calendar and copy its webcal:// link.",
  "extcal.connect": "Import",
  "extcal.cancel": "Cancel",
  "extcal.connectFailed":
    "Citame could not read that calendar. Check that it is the secret iCal address (Google) or the public calendar link (iCloud) and try again.",
  "extcal.refresh": "Update now",
  "extcal.remove": "Stop importing",
  "extcal.removed": "Calendar removed. Its upcoming busy times no longer block bookings.",
  "extcal.synced": "Updated {when} · {count} busy times",
  "extcal.never": "Not read yet",
  "extcal.conflicts": "{count} booked appointments overlap busy times from this calendar.",
  "extcal.limit": "Up to {count} calendars per person.",
  "extcal.badge": "Imported",
  "extcal.readOnly": "Change it in the imported calendar.",
  "extcal.error.unreachable": "The last update failed: the address did not answer.",
  "extcal.error.not_public": "The last update failed: the address is not public.",
  "extcal.error.not_calendar": "The last update failed: the address no longer returns a calendar.",
  "extcal.error.too_large": "The last update failed: the calendar is too large.",
  "extcal.error.rejected":
    "The last update failed: the address was refused. Copy it again from your calendar.",
};

export const externalCalendarsEsES: Record<keyof typeof externalCalendarsEn, string> = {
  "extcal.title": "Calendarios importados",
  "extcal.lead":
    "Las horas ocupadas de tu calendario de Google o Apple bloquean las reservas online. Solo se copian las horas, nunca títulos ni lugares.",
  "extcal.empty": "No hay ningún calendario importado.",
  "extcal.add": "Importar calendario",
  "extcal.label": "Nombre",
  "extcal.labelHint":
    "Se muestra en la agenda en lugar del título del evento; por ejemplo, «Personal».",
  "extcal.url": "Dirección del calendario (iCal)",
  "extcal.urlHint": "Empieza por https:// o webcal://. Trátala como una contraseña.",
  "extcal.howGoogle":
    "Google Calendar: Configuración › tu calendario › Integrar el calendario › Dirección secreta en formato iCal.",
  "extcal.howApple":
    "Calendario de Apple (iCloud): comparte el calendario como calendario público y copia su enlace webcal://.",
  "extcal.connect": "Importar",
  "extcal.cancel": "Cancelar",
  "extcal.connectFailed":
    "Citame no ha podido leer ese calendario. Comprueba que es la dirección secreta en formato iCal (Google) o el enlace de calendario público (iCloud) e inténtalo de nuevo.",
  "extcal.refresh": "Actualizar ahora",
  "extcal.remove": "Dejar de importar",
  "extcal.removed": "Calendario quitado. Sus próximas horas ocupadas ya no bloquean reservas.",
  "extcal.synced": "Actualizado {when} · {count} horas ocupadas",
  "extcal.never": "Aún no se ha leído",
  "extcal.conflicts": "{count} citas reservadas coinciden con horas ocupadas de este calendario.",
  "extcal.limit": "Hasta {count} calendarios por persona.",
  "extcal.badge": "Importada",
  "extcal.readOnly": "Cámbiala en el calendario importado.",
  "extcal.error.unreachable": "La última actualización falló: la dirección no respondió.",
  "extcal.error.not_public": "La última actualización falló: la dirección no es pública.",
  "extcal.error.not_calendar":
    "La última actualización falló: la dirección ya no devuelve un calendario.",
  "extcal.error.too_large": "La última actualización falló: el calendario es demasiado grande.",
  "extcal.error.rejected":
    "La última actualización falló: se rechazó la dirección. Cópiala de nuevo desde tu calendario.",
};
