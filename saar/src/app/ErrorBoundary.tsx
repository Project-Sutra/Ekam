import React from 'react';
import { clearVaultState } from '../common/localStore';

interface State {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, errorMessage: error?.message || 'Unexpected error' };
  }

  async handleReset() {
    await clearVaultState();
    window.location.reload();
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{ fontFamily: 'sans-serif', padding: 24, maxWidth: 480, margin: '40px auto' }}>
          <h3>Saar recovered from an error</h3>
          <p style={{ color: '#555' }}>{this.state.errorMessage}</p>
          <button
            onClick={() => this.handleReset()}
            style={{ padding: '10px 16px', cursor: 'pointer' }}
          >
            Clear Vault &amp; Restart
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}
