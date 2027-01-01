/**
 * Name-based ("logical") ids: a prefix taken from the name plus a 4-digit number, where the
 * number is the next free one for that prefix (highest in use + 1). Two records whose names
 * give the same prefix therefore get -0001, -0002, ... instead of clashing.
 *
 *   staff       "Priya Nair"              -> STAFF-PN-0001
 *   pool        "Cardiology Ward Nurses"  -> CAR-WAR-0001
 *   department  "Internal Medicine"       -> INT-MED-0001
 *   ward        "Cardiology Ward"         -> CAR-WAR-0001
 *   one word    "Surgery"                 -> SUR-0001
 */

function nameWords(name: string): string[] {
  return name
    .split(/\s+/)
    .map(word => word.replace(/[^A-Za-z0-9]/g, ''))
    .filter(word => word.length > 0);
}

/** Prefix for pools, departments and wards: first 3 characters of the first two words. */
export function nameCodePrefix(name: string): string {
  const words = nameWords(name);
  if (words.length === 0) return 'X';
  return words.slice(0, 2).map(word => word.substring(0, 3).toUpperCase()).join('-');
}

/** Prefix for staff: STAFF- plus the initials of the first two words (first 2 letters of a single word). */
export function staffIdPrefix(name: string): string {
  const words = nameWords(name);
  const initials = words.length === 0 ? 'X'
    : words.length === 1 ? words[0].substring(0, 2).toUpperCase()
    : (words[0][0] + words[1][0]).toUpperCase();
  return `STAFF-${initials}`;
}

export function formatLogicalId(prefix: string, number: number): string {
  return `${prefix}-${String(number).padStart(4, '0')}`;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Highest number used with this exact prefix among `existing`, 0 if none. */
export function highestNumber(prefix: string, existing: Iterable<string>): number {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}-(\\d+)$`);
  let max = 0;
  for (const id of existing) {
    const match = pattern.exec(id);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return max;
}

/** The next free id for `prefix` given the ids already in use. */
export function nextLogicalId(prefix: string, existing: Iterable<string>): string {
  return formatLogicalId(prefix, highestNumber(prefix, existing) + 1);
}

/** Hands out ids for many records at once (seed, bulk creates) without reusing a number. */
export class LogicalIdAllocator {
  private readonly used: Set<string>;
  constructor(existing: Iterable<string> = []) {
    this.used = new Set(existing);
  }
  next(prefix: string): string {
    const id = nextLogicalId(prefix, this.used);
    this.used.add(id);
    return id;
  }
}

/** True for a Prisma unique-constraint error on `field`. */
export function isUniqueViolationOn(err: any, field: string): boolean {
  if (err?.code !== 'P2002') return false;
  const target = err?.meta?.target;
  return Array.isArray(target) ? target.includes(field) : typeof target === 'string' && target.includes(field);
}

/**
 * Creates a record with the next free id for `prefix`. `loadExisting` returns the ids already
 * using the prefix; if a parallel create takes the same id first (unique violation on
 * `field`), the id is worked out again, up to `attempts` times.
 */
export async function createWithLogicalId<T>(
  prefix: string,
  field: string,
  loadExisting: () => Promise<string[]>,
  create: (id: string) => Promise<T>,
  attempts = 5,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    const id = nextLogicalId(prefix, await loadExisting());
    try {
      return await create(id);
    } catch (err) {
      if (attempt >= attempts || !isUniqueViolationOn(err, field)) throw err;
    }
  }
}
