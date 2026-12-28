"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * After a press that was refused, the focus belongs in the field the
 * refusal is about: the person can type at once, and a screen reader lands
 * on the problem.
 *
 * Put `form` on what holds the fields and call `refused` together with the
 * state that draws the message. Once that is on screen, the first field
 * marked invalid in it takes the focus. This runs after every layout
 * effect, so a dialog that hands the focus back to the button it was on
 * (which was disabled while the form saved) has done so already.
 */
export function useRefusalFocus<T extends HTMLElement>() {
  const form = useRef<T>(null);
  const [refusals, setRefusals] = useState(0);
  useEffect(() => {
    if (refusals === 0) return;
    const wrong = form.current?.querySelectorAll<HTMLInputElement>('[aria-invalid="true"]') ?? [];
    [...wrong].find((field) => !field.disabled)?.focus();
  }, [refusals]);
  const refused = useCallback(() => setRefusals((n) => n + 1), []);
  return { form, refused };
}
