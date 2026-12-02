import React from 'react';

interface SaarLogoMarkProps {
  size?: number;
  customLogoUrl?: string;
}

const CUSTOM_LOGO_STORAGE_KEY = 'saar_custom_logo_data_url_v1';

export function loadCustomLogoUrl(): string {
  try {
    return window.localStorage.getItem(CUSTOM_LOGO_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveCustomLogoUrl(dataUrl: string): void {
  try {
    if (dataUrl) {
      window.localStorage.setItem(CUSTOM_LOGO_STORAGE_KEY, dataUrl);
    } else {
      window.localStorage.removeItem(CUSTOM_LOGO_STORAGE_KEY);
    }
  } catch {
    // ignore quota issues
  }
}

/**
 * Saar Bindu-Nad Emblem:
 * Outer precision ring, 3 resonance arcs (Shruti -> Smaran -> Mannan),
 * and the central terracotta Bindu (Saar / essence).
 */
export const SaarLogoMark: React.FC<SaarLogoMarkProps> = ({
  size = 32,
  customLogoUrl
}) => {
  if (customLogoUrl) {
    return (
      <div
        className="saar-bindu"
        style={{ width: size, height: size, minWidth: size, minHeight: size, overflow: 'hidden' }}
        aria-hidden="true"
      >
        <img
          src={customLogoUrl}
          alt=""
          style={{ width: '100%', height: '100%', objectFit: 'contain' }}
        />
      </div>
    );
  }

  return (
    <div
      className="saar-bindu"
      style={{ width: size, height: size, minWidth: size, minHeight: size }}
      aria-hidden="true"
    >
      <svg
        width={size - 4}
        height={size - 4}
        viewBox="0 0 32 32"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
      >
        {/* Outer Shruti resonance ring */}
        <circle
          cx="16"
          cy="16"
          r="13.5"
          stroke="#C2593F"
          strokeOpacity="0.35"
          strokeWidth="1.1"
          strokeDasharray="2.5 2"
        />
        {/* Middle Smaran reflection ring */}
        <circle
          cx="16"
          cy="16"
          r="9.2"
          stroke="#D99B26"
          strokeOpacity="0.85"
          strokeWidth="1.35"
        />
        {/* Inner Mannan synthesis ring */}
        <circle
          cx="16"
          cy="16"
          r="5.4"
          stroke="#C2593F"
          strokeWidth="1.4"
        />
        {/* Central Bindu */}
        <circle cx="16" cy="16" r="2.6" fill="#C2593F" />
        {/* Cardinal precision ticks */}
        <circle cx="16" cy="2.5" r="0.9" fill="#1E1D1B" fillOpacity="0.65" />
        <circle cx="29.5" cy="16" r="0.9" fill="#1E1D1B" fill-opacity="0.65" />
        <circle cx="16" cy="29.5" r="0.9" fill="#1E1D1B" fillOpacity="0.65" />
        <circle cx="2.5" cy="16" r="0.9" fill="#1E1D1B" fillOpacity="0.65" />
      </svg>
    </div>
  );
};
