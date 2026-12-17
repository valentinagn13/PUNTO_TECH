// Departamentos de Colombia (32 + Bogotá D.C.) para validar direcciones.
export const DEPARTAMENTOS = [
  'Amazonas',
  'Antioquia',
  'Arauca',
  'Atlántico',
  'Bogotá D.C.',
  'Bolívar',
  'Boyacá',
  'Caldas',
  'Caquetá',
  'Casanare',
  'Cauca',
  'Cesar',
  'Chocó',
  'Córdoba',
  'Cundinamarca',
  'Guainía',
  'Guaviare',
  'Huila',
  'La Guajira',
  'Magdalena',
  'Meta',
  'Nariño',
  'Norte de Santander',
  'Putumayo',
  'Quindío',
  'Risaralda',
  'San Andrés y Providencia',
  'Santander',
  'Sucre',
  'Tolima',
  'Valle del Cauca',
  'Vaupés',
  'Vichada',
] as const;

/** Celular o fijo colombiano: 10 dígitos que empiezan por 3 o 60, con o sin +57. */
export const REGEX_TELEFONO = /^(\+?57\s?)?(3\d{9}|60\d{8})$/;

/** Normaliza un teléfono quitando espacios y guiones. */
export const limpiarTelefono = (t: string) => t.replace(/[\s-]/g, '');
