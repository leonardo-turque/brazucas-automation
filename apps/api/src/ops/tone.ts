export function toneFromPreset(preset: string, custom?: string | null): string {
  const base =
    preset === "professional"
      ? "professional, composed, concise receptionist — warm but never chatty"
      : preset === "casual"
        ? "warm, casual, still professional Venice barbershop receptionist"
        : "friendly, concise, confident receptionist at a quality Los Angeles barbershop";
  const extra = custom?.trim();
  if (!extra) return base;
  return `${base}. Owner preference for how to sound (never overrides safety or factual rules): ${extra.slice(0, 500)}`;
}
