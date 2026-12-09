// Calcula o hash da senha da página (scrypt, o mesmo formato de server/remote/password.ts) a partir de
// ESCRITORIO_SENHA e imprime. O iniciar.sh passa o hash ao servidor; a senha em texto não vai adiante.
import { randomBytes, scrypt } from 'node:crypto';

const senha = process.env.ESCRITORIO_SENHA ?? '';
if (senha.length < 8) {
  console.error('ESCRITORIO_SENHA precisa ter pelo menos 8 caracteres.');
  process.exit(1);
}
const logN = 15, r = 8, p = 1;
const salt = randomBytes(16);
scrypt(senha.normalize('NFC'), salt, 32, { N: 2 ** logN, r, p, maxmem: 256 * 2 ** logN * r }, (err, key) => {
  if (err) {
    console.error(err.message);
    process.exit(1);
  }
  process.stdout.write(`scrypt:${logN}:${r}:${p}:${salt.toString('base64url')}:${key.toString('base64url')}`);
});
