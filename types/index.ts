// Shared with the toolpepper.com website, which uses the same code: change it there and sync.
export interface VideoMeta {
  file: File;
  url: string;
  name: string;
  size: number;
  duration: number;
  type: string;
}

export interface Clip {
  id: string;
  index: number;
  start: number;
  end: number;
  duration: number;
  thumbnail?: string;
  // Left out of "Download all" (and of the part numbering) when true.
  skipped?: boolean;
  status: ClipStatus;
  progress: number;
  error?: string;
}

export type ClipStatus =
  | "idle"
  | "processing"
  | "ready"
  | "downloaded"
  | "error";

export interface AppError {
  message: string;
  detail?: string;
}
