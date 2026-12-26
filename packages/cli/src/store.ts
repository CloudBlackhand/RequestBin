import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export interface StoredBin {
  id: string;
  apiUrl: string;
  captureUrl: string;
  token: string;
  name: string | null;
  createdAt: string;
  expiresAt: string;
}

/** Bins created from the CLI, kept so later commands do not need the token on the command line. */
export class BinStore {
  constructor(private readonly dir: string) {}

  private get file() {
    return path.join(this.dir, 'bins.json');
  }

  async list(): Promise<StoredBin[]> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.file, 'utf8'));
      return Array.isArray(parsed) ? (parsed as StoredBin[]) : [];
    } catch {
      return [];
    }
  }

  async get(id: string): Promise<StoredBin | undefined> {
    return (await this.list()).find((b) => b.id === id);
  }

  /** The most recently saved bin that has not expired yet. */
  async latest(now = Date.now()): Promise<StoredBin | undefined> {
    return (await this.list()).find((b) => Date.parse(b.expiresAt) > now);
  }

  async save(bin: StoredBin): Promise<void> {
    const rest = (await this.list()).filter((b) => b.id !== bin.id);
    await mkdir(this.dir, { recursive: true, mode: 0o700 });
    const tmp = `${this.file}.${process.pid}.tmp`;
    await writeFile(tmp, JSON.stringify([bin, ...rest].slice(0, 50), null, 2), { mode: 0o600 });
    await rename(tmp, this.file);
    await chmod(this.file, 0o600).catch(() => undefined);
  }
}
