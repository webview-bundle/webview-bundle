export function override<T extends object, U extends object>(
  defaults: T,
  args: U | undefined
): T & U {
  const defined = Object.entries(args ?? {}).filter(([, value]) => value !== undefined);
  return { ...defaults, ...Object.fromEntries(defined) } as T & U;
}
