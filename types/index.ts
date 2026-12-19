// Same code as the toolpepper.com website uses: when you change it, keep both copies in step.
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
