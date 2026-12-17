import { z } from 'zod';

export const esquemaPaginacion = (porPaginaPorDefecto = 24, maximo = 48) =>
  z.object({
    pagina: z.coerce.number().int().min(1).max(10_000).default(1),
    porPagina: z.coerce.number().int().min(1).max(maximo).default(porPaginaPorDefecto),
  });

export function paginar<T>(datos: T[], pagina: number, porPagina: number, total: number) {
  return {
    datos,
    paginacion: {
      pagina,
      porPagina,
      total,
      totalPaginas: Math.max(1, Math.ceil(total / porPagina)),
    },
  };
}
