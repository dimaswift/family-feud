import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import FeudControl from './components/FeudControl';
import FeudQuestionEditor from './components/FeudQuestionEditor';
import SoundPicker from './components/SoundPicker';

// The board pulls in the whole 3D engine; the phone remote should not download it
const HostFeud = lazy(() => import('./components/HostFeud'));
const Board = () => (
  <Suspense fallback={<div style={{ position: 'fixed', inset: 0, background: '#05040f' }} />}>
    <HostFeud />
  </Suspense>
);

class GlobalErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('GlobalErrorBoundary caught error:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh',
          background: '#0a0e17',
          color: '#fff',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          fontFamily: 'sans-serif',
          padding: '2rem'
        }}>
          <h2 style={{ color: '#ff4444' }}>Что-то пошло не так</h2>
          <pre style={{ maxWidth: '800px', background: 'rgba(0,0,0,0.5)', padding: '1rem', borderRadius: '8px', overflow: 'auto' }}>
            {String(this.state.error?.stack || this.state.error)}
          </pre>
          <button
            onClick={() => window.location.reload()}
            style={{
              marginTop: '1.5rem',
              padding: '0.8rem 2rem',
              background: '#ffd76a',
              color: '#000',
              fontWeight: 'bold',
              border: 'none',
              borderRadius: '8px',
              cursor: 'pointer'
            }}
          >
            Перезагрузить
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// /          — the board (big screen; «100 к Одному.exe» opens it)
// /control   — the host's phone remote (QR code on the board, key Q)
// /questions — question editor
// /sounds    — choosing sounds and music (from the remote's settings)
function App() {
  return (
    <GlobalErrorBoundary>
      <Router>
        <Routes>
          <Route path="/" element={<Board />} />
          <Route path="/control" element={<FeudControl />} />
          <Route path="/questions" element={<FeudQuestionEditor />} />
          <Route path="/sounds" element={<SoundPicker />} />

          {/* addresses from the multi-game version (bookmarks on phones) */}
          <Route path="/feud/control" element={<Navigate to="/control" replace />} />
          <Route path="/feud/questions" element={<Navigate to="/questions" replace />} />
          <Route path="/host/feud/control" element={<Navigate to="/control" replace />} />
          <Route path="/host/feud/questions" element={<Navigate to="/questions" replace />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Router>
    </GlobalErrorBoundary>
  );
}

export default App;
