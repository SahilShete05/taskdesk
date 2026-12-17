import { useRef } from "react";
import { showCamera } from "./camera.ts";
import { useT } from "./i18n.ts";
import { I } from "./icons.tsx";
import { IconButton } from "./ui.tsx";

/** Open the mobile device camera only after a tap; hidden in the desktop app and on computers. */
export function Camera({ add }: { add: (files: File[]) => void }) {
  const tr = useT();
  const input = useRef<HTMLInputElement>(null);
  if (!showCamera()) return null;
  return <>
    <IconButton size="sm" label={tr("Take a photo")} tip={tr("Take a photo")} onClick={() => input.current?.click()}>
      <I.camera />
    </IconButton>
    <input ref={input} hidden type="file" accept="image/*" capture="environment" onChange={(e) => {
      const file = e.target.files?.[0];
      if (file) add([file]);
      e.target.value = "";
    }} />
  </>;
}
