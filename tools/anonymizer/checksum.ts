/** Контрольная сумма ИНН юридического лица (10 цифр) или физлица/ИП (12 цифр). */
export function isValidInn(value: string): boolean {
  if (!/^\d{10}$/.test(value) && !/^\d{12}$/.test(value)) return false
  const digits = [...value].map((ch) => Number(ch))
  if (digits.length === 10) {
    return innCheckDigit(digits, [2, 4, 10, 3, 5, 9, 4, 6, 8]) === digits[9]
  }
  const n11 = innCheckDigit(digits, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8])
  const n12 = innCheckDigit(digits, [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8])
  return n11 === digits[10] && n12 === digits[11]
}

function innCheckDigit(digits: number[], weights: number[]): number {
  let sum = 0
  for (let i = 0; i < weights.length; i += 1) sum += (digits[i] ?? 0) * (weights[i] ?? 0)
  return (sum % 11) % 10
}

/** Собирает 10- или 12-значный ИНН с верной контрольной суммой из тела без контрольных цифр. */
export function innWithChecksum(body: string): string {
  if (!/^\d{9}$/.test(body) && !/^\d{10}$/.test(body)) {
    throw new Error('Тело ИНН должно содержать 9 или 10 цифр')
  }
  if (body.length === 9) {
    const digits = [...body].map((ch) => Number(ch))
    return `${body}${innCheckDigit(digits, [2, 4, 10, 3, 5, 9, 4, 6, 8])}`
  }
  const digits = [...body].map((ch) => Number(ch))
  const n11 = innCheckDigit(digits, [7, 2, 4, 10, 3, 5, 9, 4, 6, 8])
  const with11 = [...digits, n11]
  const n12 = innCheckDigit(with11, [3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8])
  return `${body}${n11}${n12}`
}

/** Контрольное число СНИЛС: сумма digit_i * (9 - i) для первых 9 цифр. */
export function snilsChecksum(nineDigits: string): string {
  if (!/^\d{9}$/.test(nineDigits)) throw new Error('СНИЛС без контрольного числа должен содержать 9 цифр')
  let sum = 0
  for (let i = 0; i < 9; i += 1) sum += Number(nineDigits[i]) * (9 - i)
  let check = sum
  if (sum > 101) check = sum % 101
  if (check === 100 || check === 101) check = 0
  return String(check).padStart(2, '0')
}

export function isValidSnils(value: string): boolean {
  const digits = value.replace(/\D/g, '')
  if (digits.length !== 11) return false
  return snilsChecksum(digits.slice(0, 9)) === digits.slice(9)
}

export function snilsWithChecksum(nineDigits: string): string {
  return `${nineDigits}${snilsChecksum(nineDigits)}`
}
