import { createContext, useContext, useEffect } from 'react';

type ModalControls = {
  /** Content reports whether it holds input that closing would lose. */
  setDirty: (dirty: boolean) => void;
  /** Close the surrounding modal the same way its X does (asks first when dirty). */
  requestClose: () => void;
};

export const ModalControlsContext = createContext<ModalControls | null>(null);

/** Null when the content is not inside a Modal (e.g. the full-page version). */
export function useModalControls(): ModalControls | null {
  return useContext(ModalControlsContext);
}

/** Tell the surrounding Modal, if any, that closing now would lose input. */
export function useModalDirty(dirty: boolean) {
  const controls = useContext(ModalControlsContext);
  useEffect(() => {
    controls?.setDirty(dirty);
  }, [controls, dirty]);
  useEffect(() => () => controls?.setDirty(false), [controls]);
}
