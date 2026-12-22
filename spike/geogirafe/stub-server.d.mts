import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
export const HOST: string;
export const PORT: number;
export function geometryProblem(geometry: unknown, type: string): string | null;
export function createStub(options?: { sandboxFile?: string; viewerDir?: string }): Server;
export function listen(server: Server, port?: number): Promise<AddressInfo>;
