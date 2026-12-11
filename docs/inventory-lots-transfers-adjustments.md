# Inventario: reglas de lotes, traslados y ajustes

## Bodegas

Cada tipo de inventario usa **Bodega principal** y **Bodega despachos**. Las cantidades quedan separadas por bodega. Los lotes nuevos se reciben en Bodega principal; el movimiento a Despachos se registra mediante traslados, que admiten cantidades parciales y conservan el mismo serial LP.

Las salidas generales para facturación solo se registran desde Bodega despachos. El servidor bloquea cualquier salida que exceda la existencia de la bodega. Las facturas históricas importadas de Alegra son consulta y no alteran inventario.

## Lotes

Cualquier persona con permiso de registrar inventario puede ingresar un lote. La serie es única para toda la empresa y avanza de forma consecutiva como LP-001, LP-002… sin reiniciarse. El lote conserva ítem, cantidad recibida, fecha, bodega, responsable y origen:

- **Compra:** número de factura de proveedor y precio unitario de compra.
- **Fabricación:** número de OT. La conciliación contra la cantidad esperada se integra cuando se implemente Producción.

El conteo por lote se registra en la recepción. Los conteos posteriores son conteos diarios de la existencia total de cada ítem en cada bodega; no modifican cantidades por lote.

## Traslados

Los permisos de inventario permiten traslados parciales o totales entre las dos bodegas. Cada traslado guarda fecha, cantidad y observación, y registra la salida y entrada con el mismo serial del lote. No se permite trasladar más de lo disponible en el lote y bodega de origen.

## Ajustes

Solo el perfil con todos los permisos puede registrar y aprobar un ajuste. Cada ajuste tiene consecutivo único AI-001, AI-002… y exige una causa trazable, por ejemplo, conteo equivocado o entrega incorrecta desde el lote. Debe quedar asociado a factura de proveedor si el origen fue compra o a una OT si fue fabricación. Un ajuste que deje saldo negativo es rechazado.

## Integración pendiente de módulos

La pantalla de inventario central y sus movimientos se conectan al esquema remoto. La referencia de factura de proveedor y la OT quedan registradas junto al movimiento; los vínculos a registros maestros de Compras y Producción se conectarán al implementar esos módulos. La conciliación de entregas de una OT frente a su cantidad esperada también queda pendiente de Producción. Las devoluciones de vendedores externos siguen en el módulo de inventario interno con conciliación y no se reemplazan por este flujo de lotes.
