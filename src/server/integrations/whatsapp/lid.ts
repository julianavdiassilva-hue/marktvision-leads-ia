/**
 * Código interno do WhatsApp (@lid) ↔ número de telefone.
 * O WhatsApp passou a identificar parte dos clientes por um código (ex.: 111338940547244@lid) no lugar do telefone.
 * O servidor Evolution (Baileys) guarda a correspondência código ↔ número nos arquivos da sessão
 * (lid-mapping-<número>.json e lid-mapping-<código>_reverse.json). Lemos esses arquivos SOMENTE para leitura
 * (pasta montada como read-only em EVOLUTION_SESSIONS_DIR). Sem a pasta, nada muda: o contato fica com o código.
 */
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

const userOf = (jid: string) => jid.split("@")[0].split(":")[0].replace(/\D/g, "");
let dirs: { at: number; list: string[] } | null = null;

async function sessionDirs(): Promise<string[]> {
  const root = process.env.EVOLUTION_SESSIONS_DIR;
  if (!root) return [];
  if (dirs && Date.now() - dirs.at < 60_000) return dirs.list;
  try {
    const list = (await readdir(root, { withFileTypes: true })).filter((d) => d.isDirectory()).map((d) => path.join(root, d.name));
    dirs = { at: Date.now(), list };
  } catch { dirs = { at: Date.now(), list: [] }; }
  return dirs.list;
}

async function readKey(file: string): Promise<string | null> {
  for (const dir of await sessionDirs()) {
    try {
      const v = JSON.parse(await readFile(path.join(dir, file), "utf8"));
      if (typeof v === "string" && /^\d{8,16}$/.test(v)) return v;
    } catch { /* arquivo inexistente nesta sessão */ }
  }
  return null;
}

/** Telefone (só dígitos, com DDI) do código @lid, se o servidor do WhatsApp souber. */
export async function phoneForLid(lid: string): Promise<string | null> {
  const u = userOf(lid);
  return u ? readKey(`lid-mapping-${u}_reverse.json`) : null;
}

/** Código @lid do telefone (dígitos com DDI), se o servidor do WhatsApp souber. */
export async function lidForPhone(phone: string): Promise<string | null> {
  const u = userOf(phone);
  const lid = u ? await readKey(`lid-mapping-${u}.json`) : null;
  return lid ? `${lid}@lid` : null;
}

/** Completa o telefone e/ou o código do contato com a correspondência guardada na sessão. */
export async function enrichPeer<T extends { phone: string | null; userId: string | null }>(peer: T): Promise<T> {
  if (!process.env.EVOLUTION_SESSIONS_DIR) return peer;
  if (peer.userId?.endsWith("@lid") && !peer.phone) return { ...peer, phone: await phoneForLid(peer.userId) };
  if (peer.phone && !peer.userId) return { ...peer, userId: await lidForPhone(peer.phone) };
  return peer;
}

/** Nome "de verdade": o WhatsApp manda o próprio código/número como nome quando o cliente não tem nome. */
export const realName = (name: string | null | undefined) => (name && !/^[+\d\s().-]+$/.test(name.trim()) ? name.trim() : null);
