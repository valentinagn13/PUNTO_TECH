// Integración con Bold (Botón de pagos). Documentación oficial:
//   https://developers.bold.co/pagos-en-linea/boton-de-pagos/integracion-manual/integracion-manual
//   https://www.developers.bold.co/webhook
//   https://www.developers.bold.co/pagos-en-linea/consulta-de-transacciones
// La llave SECRETA solo vive aquí (servidor): firma los pagos y verifica los
// webhooks. Al navegador solo llega la llave de identidad, que es pública.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const BOLD_SCRIPT = 'https://checkout.bold.co/library/boldPaymentButton.js';
const URL_CONSULTA = 'https://payments.api.bold.co/v2/payment-voucher';

/**
 * Hash de integridad del botón: SHA256 en hexadecimal de
 * {order-id}{monto}{divisa}{llave secreta}, sin separadores.
 */
export function firmaIntegridad(orderId: string, monto: number, divisa: string, llaveSecreta: string): string {
  return createHash('sha256').update(`${orderId}${monto}${divisa}${llaveSecreta}`).digest('hex');
}

/**
 * Verifica el header x-bold-signature de un webhook: HMAC-SHA256 (hex) del
 * cuerpo CRUDO codificado en Base64, con la llave secreta. Comparación en
 * tiempo constante.
 */
export function firmaWebhookValida(cuerpo: Buffer, firma: unknown, llaveSecreta: string): boolean {
  if (typeof firma !== 'string' || !/^[0-9a-f]{64}$/i.test(firma)) return false;
  const esperada = createHmac('sha256', llaveSecreta).update(cuerpo.toString('base64')).digest('hex');
  return timingSafeEqual(Buffer.from(esperada, 'hex'), Buffer.from(firma.toLowerCase(), 'hex'));
}

/** order-id de un intento de pago: código del pedido + sufijo aleatorio (máx. 60, [A-Za-z0-9_-]). */
export const nuevaReferencia = (codigo: string) => `${codigo}-${randomBytes(4).toString('hex')}`;

/** Código del pedido a partir del order-id ("PT-001234-a1b2c3d4" → "PT-001234"). */
export function codigoDeReferencia(referencia: unknown): string | null {
  return typeof referencia === 'string' ? (/^(PT-\d{6})-[0-9a-f]{8}$/i.exec(referencia)?.[1]?.toUpperCase() ?? null) : null;
}

/** Estados de Bold. En proceso: PROCESSING, PENDING (PSE). Finales: los demás. */
export type EstadoBold =
  | 'APPROVED'
  | 'REJECTED'
  | 'FAILED'
  | 'VOIDED'
  | 'PROCESSING'
  | 'PENDING'
  | 'NO_TRANSACTION_FOUND';

export interface ConsultaBold {
  estado: EstadoBold | string;
  transaccion: string | null;
  monto: number | null;
  datos: Record<string, unknown>;
}

/**
 * Consulta activa del estado de un intento (solo aplica al Botón de pagos).
 * Bold indica que una transacción puede tardar hasta 10 minutos en aparecer:
 * por eso el webhook es la fuente principal y esto es el respaldo.
 * Devuelve null si Bold no responde (no se debe tomar ninguna decisión).
 */
export async function consultarPago(referencia: string, llaveIdentidad: string): Promise<ConsultaBold | null> {
  try {
    const r = await fetch(`${URL_CONSULTA}/${encodeURIComponent(referencia)}`, {
      headers: { Authorization: `x-api-key ${llaveIdentidad}` },
      signal: AbortSignal.timeout(8000),
    });
    // 404: Bold no tiene ninguna transacción con esa referencia (verificado
    // contra la API real: "La referencia … no fue encontrada").
    const sinTransaccion = { estado: 'NO_TRANSACTION_FOUND', transaccion: null, monto: null, datos: {} };
    if (r.status === 404) return sinTransaccion;
    // 400 "payment_method none is not an allowed value": el cliente abrió la
    // pasarela pero nunca eligió medio de pago (respuesta real del sandbox de
    // Bold). No hubo pago: equivale a "sin transacción".
    if (r.status === 400) {
      const texto = await r.text();
      return /payment_method[\s\S]*none is not an allowed value/i.test(texto) ? sinTransaccion : null;
    }
    if (!r.ok) return null;
    const datos = (await r.json()) as Record<string, unknown>;
    const total = Number(datos.total ?? datos.amount);
    return {
      estado: String(datos.payment_status ?? ''),
      transaccion: typeof datos.transaction_id === 'string' ? datos.transaction_id : null,
      monto: Number.isFinite(total) && total > 0 ? total : null,
      datos,
    };
  } catch {
    return null;
  }
}

export const EN_PROCESO = new Set(['PROCESSING', 'PENDING']);
export const RECHAZADOS = new Set(['REJECTED', 'FAILED', 'VOIDED']);
