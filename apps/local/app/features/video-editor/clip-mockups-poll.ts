import { Schema } from "effect";
import { httpRequest } from "@/packages/http";

export const CLIP_MOCKUPS_POLL_MS = 2000;

const SignatureResponse = Schema.Struct({ signature: Schema.String });

export const haveClipMockupsChanged = async (
  videoId: string,
  shownSignature: string
): Promise<boolean> => {
  try {
    const response = await httpRequest(
      `/api/videos/${videoId}/clip-mockups-signature`
    );
    if (!response.ok) return false;
    const { signature } = Schema.decodeUnknownSync(SignatureResponse)(
      await response.json()
    );
    return signature !== shownSignature;
  } catch {
    return false;
  }
};
