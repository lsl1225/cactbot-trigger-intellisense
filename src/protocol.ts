import type { Document } from './analysis/service';

export type Operation = 'diagnostics' | 'complete' | 'hover' | 'signature';
export type Result<K extends Operation> = ReturnType<Document[K]>;
export type Request = {
  id: number; uri: string; version: number; text: string; byPath: boolean;
  op: Operation; pos: number; syntax: boolean;
};
export type Reply = { id: number; result?: Result<Operation>; error?: string };
