import { useEffect, useState } from 'react';

export type FormFactor = 'pocket' | 'console';

function detectFormFactor(): FormFactor {
  const width = window.visualViewport?.width ?? window.innerWidth;
  return width >= 600 ? 'console' : 'pocket';
}

export function useFormFactor(): FormFactor {
  const [formFactor, setFormFactor] = useState<FormFactor>(() =>
    typeof window !== 'undefined' ? detectFormFactor() : 'pocket'
  );

  useEffect(() => {
    const update = () => setFormFactor(detectFormFactor());
    update();

    window.addEventListener('resize', update);
    window.addEventListener('orientationchange', update);
    window.visualViewport?.addEventListener('resize', update);

    return () => {
      window.removeEventListener('resize', update);
      window.removeEventListener('orientationchange', update);
      window.visualViewport?.removeEventListener('resize', update);
    };
  }, []);

  return formFactor;
}
