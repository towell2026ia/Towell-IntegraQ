export type PlanProgress = {
  linked: boolean;
  value: number | null;
  verifiedAt: string | null;
  unavailable: boolean;
};

export const unlinkedProgress: PlanProgress = {
  linked: false, value: null, verifiedAt: null, unavailable: false,
};

export function planProgressLabel(reading: PlanProgress) {
  if (!reading.linked) return "Pendiente de vincular";
  const value = reading.value === null ? "Sin medición confirmada" : reading.value + "%";
  return reading.unavailable ? value + " · No se pudo actualizar" : value;
}
