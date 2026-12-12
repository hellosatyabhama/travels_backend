/**
 * Local breached/common password screening. Nothing is sent to an external service.
 *
 * With a 15 character minimum, the useful denylist is (a) well known long passwords and (b) passwords
 * that are just common words, keyboard walks or counting patterns repeated or padded with digits.
 * `isCommonPassword` normalises (lower case, leetspeak, digits/symbols removed) and rejects anything
 * built only from `COMMON_TOKENS`. Extend with a larger offline list (e.g. HIBP SHA-1 prefix files
 * loaded at deploy time) without changing the interface.
 */
export const COMMON_PASSWORDS = new Set<string>([
  'passwordpassword', 'password12345678', 'password123456789', 'iloveyouiloveyou', 'qwertyuiopasdfgh', 'qwertyuiop123456',
  'abcdefghijklmnop', 'abcdefghijklmno', '1234567890123456', '123456789012345', '12345678901234567890', '0123456789012345',
  'letmeinletmein1', 'welcomewelcome1', 'administrator123', 'administrator1234', 'changemechangeme', 'changeme1234567',
  'trustno1trustno1', 'monkeymonkeymonkey', 'dragondragondragon', 'footballfootball', 'baseballbaseball', 'princessprincess',
  'sunshinesunshine', 'superman12345678', 'masterkey1234567', 'passw0rdpassw0rd', 'p@ssw0rdp@ssw0rd', 'welcometosbtravels',
  'sbtravelssbtravels', 'sbtravels1234567', 'sbtravelspassword', 'travelstravels123', 'incorrecthorsebatterystaple',
]);

const COMMON_TOKENS = [
  'password', 'passwd', 'pass', 'admin', 'administrator', 'root', 'welcome', 'login', 'letmein', 'qwerty', 'qwertyuiop', 'asdfgh',
  'asdfghjkl', 'zxcvbn', 'zxcvbnm', 'abc', 'abcdef', 'abcdefgh', 'iloveyou', 'monkey', 'dragon', 'football', 'baseball', 'master',
  'sunshine', 'princess', 'superman', 'batman', 'trustno', 'shadow', 'michael', 'jordan', 'hello', 'freedom', 'whatever', 'secret',
  'changeme', 'default', 'test', 'user', 'guest', 'taxi', 'cab', 'travels', 'travel', 'sbtravels', 'driver', 'customer', 'india',
  'delhi', 'mumbai', 'bangalore', 'chennai', 'kolkata', 'hyderabad', 'cricket', 'krishna', 'ganesh', 'lakshmi', 'one', 'two', 'three',
  'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'the', 'my', 'is', 'me', 'you', 'love',
].sort((a, b) => b.length - a.length);

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i' };

export function isCommonPassword(password: string): boolean {
  const lower = password.normalize('NFKC').toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return true;
  // Greedy token cover over the leet-decoded, letters-only form.
  const letters = [...lower].map((c) => LEET[c] ?? c).join('').replace(/[^a-z]/g, '');
  if (letters.length === 0) return true; // digits/symbols only, e.g. 1234567890123456
  let rest = letters;
  let progressed = true;
  while (rest.length > 0 && progressed) {
    progressed = false;
    for (const t of COMMON_TOKENS) {
      if (rest.startsWith(t)) {
        rest = rest.slice(t.length);
        progressed = true;
        break;
      }
    }
  }
  return rest.length === 0;
}
