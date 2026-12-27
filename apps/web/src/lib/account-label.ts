// A bank may send the last four both in the name and in the mask field.
// Change the display only, and only when the trailing identifier matches.
export function accountIdentity(name: string, mask?: string | null) {
  const ending = mask?.trim();
  if (!ending) return { name, mask: null };
  const suffix = /(\d{4})\)?$/.exec(name.trimEnd());
  if (suffix?.[1] !== ending) return { name, mask: ending };

  const prefix = name.slice(0, suffix.index);
  const stem = prefix
    .trimEnd()
    .replace(/(?:[.…•·*#(–—-]+|\bx{2,})$/iu, "")
    .trimEnd()
    .replace(/\bending\s+(?:in|with)$/iu, "")
    .trimEnd();
  if (!stem) return { name, mask: null };
  // Keep a number that is part of a longer identifier or nickname.
  return { name: stem === prefix ? name : stem, mask: ending };
}

export function accountLabel(name: string, mask?: string | null) {
  const parts = accountIdentity(name, mask);
  return parts.mask ? parts.name + " ••" + parts.mask : parts.name;
}
