# Cadenas: varios centros, cada uno con su instalación

Citame gestiona un centro por instalación. Una cadena con varios centros, por ejemplo «Sisters of Beauty 1» y «Sisters of Beauty 2», monta una instalación por centro. Así, cada centro mantiene por separado:

- su facturación: emisor, NIF, series y cadena VeriFactu;
- su catálogo y sus precios;
- su equipo y sus horarios;
- su stock;
- su página de reservas.

Los dueños vinculan los centros entre sí para ver sus cifras juntas.

## Vincular un centro

1. En el centro que va a compartir sus cifras, ve a **Ajustes → Integraciones** y crea una clave con el permiso «Compartir las cifras de este centro con otro centro de la cadena» (`chain:read`). Esa clave no puede reservar ni ver datos de clientes.
2. En el centro desde el que quieres ver la cadena, ve a **Informes → Cadena → Vincular un centro**. Escribe un nombre, la dirección https del otro centro y la clave.
3. Citame comprueba la dirección y la clave haciendo una lectura real antes de guardarlas.

Para ver la cadena desde los dos centros, vincúlalos en los dos sentidos, cada uno con su propia clave. Se pueden vincular hasta 10 centros.

Cada centro vinculado muestra qué permite su clave. Para dar más permisos, cámbialos en una clave nueva del otro centro y vuelve a vincularlo. Citame vuelve a comprobar los centros cada hora, y también al pulsar «Comprobar ahora».

## Página de reservas

La página de reservas de un centro ofrece los otros centros vinculados: «Estás reservando en Sisters 1 · Elegir otro centro» lleva a la página de reservas del centro elegido, con su dirección. Cualquier clave con permisos de cadena basta para esto. Para que un centro no aparezca, desmarca «Ofrecerlo en la página de reservas» en Informes → Cadena.

## Qué se ve

Para las fechas elegidas, cada centro aparece en una fila con:

- citas totales y citas realizadas;
- ventas de servicios y cobrado neto;
- clientes atendidos;
- ocupación y no presentados;
- productos con stock bajo;
- sus servicios más reservados.

Debajo aparece el total de los centros que han respondido. Cada centro lee las fechas en su propia zona horaria, y los importes están en euros.

Un centro que no responde, que ha rechazado la clave o que tiene una versión incompatible aparece con el motivo, y no se suma al total. El enlace «Abrir» lleva a los informes de ese centro, donde hay que iniciar sesión con la cuenta de ese centro.

## Seguridad

- Solo la propiedad puede vincular centros o ver la cadena.
- La clave del otro centro se guarda cifrada (AES-GCM, con una clave derivada de `BETTER_AUTH_SECRET`). Solo se muestran sus primeros caracteres.
- Citame solo se conecta a direcciones https públicas. Comprueba el DNS en cada lectura, no sigue redirecciones, espera como máximo 8 s y lee como máximo 64 KB.
- Lo que un centro comparte son totales, sin nombres, teléfonos ni notas. La lectura se hace en `GET /api/integrations/v1/chain/summary?from=&to=` y cuenta para el límite de peticiones de las integraciones.
- Para cortar el acceso a un centro, revoca su clave en ese centro. Quitarlo de la cadena solo deja de mostrar sus cifras.

## Lo que no hace

- Las clientas no son compartidas: si una va a los dos centros, tiene una ficha en cada uno, con sus bonos, sus tarjetas regalo y sus puntos.
- No hay inicio de sesión único: cada centro tiene sus propias cuentas.
- No se pueden traspasar productos entre centros.
- Una profesional que trabaja en los dos centros tiene una agenda en cada uno, y no se evita que le reserven a la misma hora en ambos.
- La aplicación de escritorio no muestra la cadena.
