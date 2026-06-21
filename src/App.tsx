import { useState, useEffect, useRef } from 'react';
import { 
  Download, 
  Video, 
  Music, 
  Settings, 
  AlertCircle, 
  List, 
  Loader2, 
  Sparkles, 
  Monitor, 
  Smartphone, 
  Tablet, 
  X, 
  ArrowRight,
  RefreshCw
} from 'lucide-react';

interface Format {
  format_id: string;
  ext: string;
  resolution: string;
  filesize: number | null;
  tbr: number | null;
  vcodec: string;
  acodec: string;
  format_note?: string;
  asr?: number;
}

const BACKEND_URL = 'http://localhost:8000';

function App() {
  // Input URL & settings
  const [url, setUrl] = useState('');
  const [quality, setQuality] = useState('best');
  const [showAdvanced, setShowAdvanced] = useState(false);
  
  // Advanced list formats state
  const [formats, setFormats] = useState<Format[]>([]);
  const [formatsLoading, setFormatsLoading] = useState(false);
  const [formatsError, setFormatsError] = useState('');
  const [selectedFormatId, setSelectedFormatId] = useState<string | null>(null);

  // Active download state
  const [isDownloading, setIsDownloading] = useState(false);
  const [statusText, setStatusText] = useState('Idle');
  const [progress, setProgress] = useState(0);
  const [speed, setSpeed] = useState('');
  const [eta, setEta] = useState('');
  const [fileSize, setFileSize] = useState('');
  const [terminalLogs, setTerminalLogs] = useState<string[]>([]);
  const [showTerminal, setShowTerminal] = useState(true);

  // Error state
  const [errorMsg, setErrorMsg] = useState('');

  const terminalEndRef = useRef<HTMLDivElement>(null);

  // Auto-scroll terminal to bottom when new logs arrive
  useEffect(() => {
    if (terminalEndRef.current) {
      terminalEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [terminalLogs]);

  // Extract YouTube video ID
  const getYoutubeId = (urlStr: string) => {
    const regExp = /^.*(youtu.be\/|v\/|u\/\w\/|embed\/|watch\?v=|\&v=)([^#\&\?]*).*/;
    const match = urlStr.match(regExp);
    return (match && match[2].length === 11) ? match[2] : null;
  };

  // Validate URL structure
  const isValidYoutubeUrl = (urlStr: string) => {
    return getYoutubeId(urlStr) !== null;
  };

  // Fetch advanced formats list
  const handleFetchFormats = async () => {
    if (!url) {
      setFormatsError('Please enter a YouTube video URL first.');
      return;
    }
    const videoId = getYoutubeId(url);
    if (!videoId) {
      setFormatsError('Invalid YouTube URL. Please make sure it contains a video ID.');
      return;
    }

    setFormatsLoading(true);
    setFormatsError('');
    setFormats([]);
    setSelectedFormatId(null);

    try {
      const response = await fetch(`${BACKEND_URL}/formats/${videoId}`);
      if (!response.ok) {
        throw new Error('Failed to fetch format information from server.');
      }
      const data = await response.json();
      
      if (data.error && !data.output) {
        throw new Error(data.error);
      }

      // Parse JSON output from yt-dlp --dump-json
      const meta = JSON.parse(data.output);
      if (meta && meta.formats) {
        const rawFormats: any[] = meta.formats;
        const parsedFormats: Format[] = rawFormats.map((f: any) => ({
          format_id: f.format_id,
          ext: f.ext,
          resolution: f.resolution || (f.vcodec !== 'none' ? `${f.width}x${f.height}` : 'audio only'),
          filesize: f.filesize || f.filesize_approx || null,
          tbr: f.tbr || null,
          vcodec: f.vcodec || 'none',
          acodec: f.acodec || 'none',
          format_note: f.format_note || '',
          asr: f.asr || null
        }));
        // Sort formats: combined/video first, then high quality, then audio
        setFormats(parsedFormats);
      } else {
        throw new Error('No formats found in the video metadata.');
      }
    } catch (err: any) {
      console.error(err);
      setFormatsError(err.message || 'An error occurred while fetching formats.');
    } finally {
      setFormatsLoading(false);
    }
  };

  // Stream downloader consumer
  const handleStartDownload = async (customFormatId?: string) => {
    if (!url) {
      setErrorMsg('Please enter a YouTube video URL.');
      return;
    }
    if (!isValidYoutubeUrl(url)) {
      setErrorMsg('Please enter a valid YouTube URL (e.g., https://www.youtube.com/watch?v=...)');
      return;
    }

    // Reset states
    setIsDownloading(true);
    setErrorMsg('');
    setProgress(0);
    setSpeed('');
    setEta('');
    setFileSize('');
    setTerminalLogs([]);
    setStatusText('Connecting to downloader...');

    // Regex for parsing yt-dlp progress
    const progressRegex = /\[download\]\s+(\d+(?:\.\d+)?)\%\s+of\s+([~\w\.\/\+]+)(?:\s+at\s+([\w\.\/\+]+))?(?:\s+ETA\s+([\w\.\:]+))?/;

    try {
      const payload = {
        url,
        quality: customFormatId ? (formats.find(f => f.format_id === customFormatId)?.vcodec === 'none' ? 'audio' : 'best') : quality,
        format_id: customFormatId || selectedFormatId || null
      };

      const response = await fetch(`${BACKEND_URL}/download/stream`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }

      if (!response.body) {
        throw new Error('No response body stream found.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || ''; // Keep the last incomplete block in the buffer

        for (const rawLine of lines) {
          if (rawLine.startsWith('data: ')) {
            const logLine = rawLine.replace('data: ', '').trim();
            if (!logLine) continue;

            // Add line to terminal
            setTerminalLogs((prev) => [...prev, logLine]);

            // Determine status and parse metrics
            if (logLine.includes('[download]') && logLine.includes('%')) {
              setStatusText('Downloading video segments...');
              const match = logLine.match(progressRegex);
              if (match) {
                const percentVal = parseFloat(match[1]);
                setProgress(percentVal);
                setFileSize(match[2]);
                if (match[3]) setSpeed(match[3]);
                if (match[4]) setEta(match[4]);
              }
            } else if (logLine.includes('[Merger]')) {
              setStatusText('Merging audio and video channels...');
              setProgress(99);
            } else if (logLine.includes('[ExtractAudio]')) {
              setStatusText('Extracting audio track...');
              setProgress(95);
            } else if (logLine.startsWith('[SUCCESS]')) {
              const file = logLine.replace('[SUCCESS] ', '').trim();
              const fileUrl = `${BACKEND_URL}/downloads/${encodeURIComponent(file)}`;
              
              // Automatically trigger the direct browser download
              const link = document.createElement('a');
              link.href = fileUrl;
              link.setAttribute('download', file);
              document.body.appendChild(link);
              link.click();
              document.body.removeChild(link);
            } else if (logLine.startsWith('ERROR:')) {
              throw new Error(logLine.replace('ERROR:', ''));
            }
          }
        }
      }
    } catch (err: any) {
      console.error(err);
      setErrorMsg(err.message || 'Download failed due to a server error.');
      setStatusText('Download failed');
    } finally {
      setIsDownloading(false);
    }
  };



  // Size formatter for format list
  const formatBytes = (bytes: number | null) => {
    if (bytes === null) return 'unknown size';
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + ' ' + sizes[i];
  };

  const getFormatType = (f: Format) => {
    if (f.vcodec !== 'none' && f.acodec !== 'none') return 'both';
    if (f.vcodec !== 'none') return 'video';
    return 'audio';
  };

  return (
    <div className="container">
      {/* Brand Header */}
      <header className="app-header">
        <div className="logo-container">
          <svg className="logo-icon" viewBox="0 0 24 24" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <defs>
              <linearGradient id="logo-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#6366f1" />
                <stop offset="50%" stopColor="#a855f7" />
                <stop offset="100%" stopColor="#ec4899" />
              </linearGradient>
            </defs>
            <path d="M22.54 6.42a2.78 2.78 0 0 0-1.94-2C18.88 4 12 4 12 4s-6.88 0-8.6.46a2.78 2.78 0 0 0-1.94 2A29 29 0 0 0 1 11.75a29 29 0 0 0 .46 5.33A2.78 2.78 0 0 0 3.4 19c1.72.46 8.6.46 8.6.46s6.88 0 8.6-.46a2.78 2.78 0 0 0 1.94-2 29 29 0 0 0 .46-5.25 29 29 0 0 0-.46-5.33z" />
            <polygon points="9.75 15.02 15.5 11.75 9.75 8.48 9.75 15.02" fill="url(#logo-grad)" stroke="none" />
          </svg>
        </div>
        <h1 className="app-title">SkyStream</h1>
        <p className="app-subtitle">A premium real-time YouTube downloader & converter</p>
      </header>

      {/* Main glassmorphic wrapper */}
      <main className="glass-card">
        
        {/* State 1: Active Downloading Screen */}
        {isDownloading ? (
          <div className="progress-panel">
            <div className="progress-header">
              <div className="status-indicator">
                <span className="pulse-dot"></span>
                <span>{statusText}</span>
              </div>
              <div className="speed-eta-metrics">
                {speed && <span>⚡ {speed}</span>}
                {eta && <span>⏳ ETA: {eta}</span>}
              </div>
            </div>

            <div className="linear-progress-container">
              <div className="linear-progress-bar" style={{ width: `${progress}%` }}></div>
            </div>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9rem', color: 'var(--text-muted)' }}>
              <span>{fileSize ? `Downloading ${fileSize}` : ''}</span>
              <span>{Math.round(progress)}%</span>
            </div>

            {/* Simulated Live Terminal Widget */}
            <div className="terminal-widget">
              <div className="terminal-header" onClick={() => setShowTerminal(!showTerminal)} style={{ cursor: 'pointer' }}>
                <div className="terminal-buttons">
                  <span className="terminal-btn terminal-btn-red"></span>
                  <span className="terminal-btn terminal-btn-yellow"></span>
                  <span className="terminal-btn terminal-btn-green"></span>
                </div>
                <div className="terminal-title">LIVE PROCESS OUTPUT</div>
                <div style={{ fontSize: '0.75rem', color: 'var(--text-dim)' }}>
                  {showTerminal ? 'Click to collapse' : 'Click to expand'}
                </div>
              </div>
              
              {showTerminal && (
                <div className="terminal-body">
                  {terminalLogs.map((log, idx) => {
                    let logType = 'info';
                    if (log.includes('ERROR:') || log.includes('Failed')) logType = 'error';
                    if (log.includes('[SUCCESS]') || log.includes('100%')) logType = 'success';
                    return (
                      <div key={idx} className={`terminal-line ${logType}`}>
                        {log}
                      </div>
                    );
                  })}
                  <div ref={terminalEndRef}></div>
                </div>
              )}
            </div>
          </div>
        ) : (
          /* State 2: Normal Form / Configuration Input Screen */
          <div>
            {errorMsg && (
              <div style={{
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.2)',
                borderRadius: '12px',
                padding: '1rem',
                marginBottom: '1.5rem',
                color: 'var(--accent-red)',
                display: 'flex',
                alignItems: 'center',
                gap: '0.6rem',
                fontSize: '0.95rem'
              }}>
                <AlertCircle size={20} />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* URL Input */}
            <div className="input-group">
              <Sparkles className="input-icon" size={22} />
              <input 
                type="text" 
                className="url-input" 
                placeholder="Paste YouTube link here..."
                value={url}
                onChange={(e) => {
                  setUrl(e.target.value);
                  setErrorMsg('');
                }}
              />
              {url && (
                <button className="clear-btn" onClick={() => setUrl('')}>
                  <X size={16} />
                </button>
              )}
            </div>

            {/* Quality Preset Selection Grid */}
            <div className="section-title">
              <Video size={18} />
              <span>Select Quality Preset</span>
            </div>
            <div className="quality-grid">
              <div 
                className={`quality-card ${quality === 'best' && !selectedFormatId ? 'selected' : ''}`}
                onClick={() => {
                  setQuality('best');
                  setSelectedFormatId(null);
                }}
              >
                <Sparkles className="quality-card-icon" />
                <div className="quality-name">Best Quality</div>
                <div className="quality-desc">Highest Available</div>
              </div>

              <div 
                className={`quality-card ${quality === '1080' && !selectedFormatId ? 'selected' : ''}`}
                onClick={() => {
                  setQuality('1080');
                  setSelectedFormatId(null);
                }}
              >
                <Monitor className="quality-card-icon" />
                <div className="quality-name">1080p HD</div>
                <div className="quality-desc">Crisp & Balanced</div>
              </div>

              <div 
                className={`quality-card ${quality === '720' && !selectedFormatId ? 'selected' : ''}`}
                onClick={() => {
                  setQuality('720');
                  setSelectedFormatId(null);
                }}
              >
                <Tablet className="quality-card-icon" />
                <div className="quality-name">720p HD</div>
                <div className="quality-desc">Standard Video</div>
              </div>

              <div 
                className={`quality-card ${quality === '480' && !selectedFormatId ? 'selected' : ''}`}
                onClick={() => {
                  setQuality('480');
                  setSelectedFormatId(null);
                }}
              >
                <Smartphone className="quality-card-icon" />
                <div className="quality-name">480p SD</div>
                <div className="quality-desc">Low Bandwidth</div>
              </div>

              <div 
                className={`quality-card ${quality === 'audio' && !selectedFormatId ? 'selected' : ''}`}
                onClick={() => {
                  setQuality('audio');
                  setSelectedFormatId(null);
                }}
              >
                <Music className="quality-card-icon" />
                <div className="quality-name">Audio Only</div>
                <div className="quality-desc">Clean MP4/M4A</div>
              </div>
            </div>

            {/* Action Trigger Button */}
            <button 
              className="btn-primary" 
              onClick={() => handleStartDownload()}
              disabled={!url || isDownloading}
            >
              <Download size={22} />
              <span>Download Preset {quality === 'audio' ? 'Audio' : 'Video'}</span>
            </button>

            {/* Advanced toggle */}
            <div className="advanced-toggle-container">
              <button 
                className="btn-link"
                onClick={() => {
                  setShowAdvanced(!showAdvanced);
                  if(!showAdvanced && formats.length === 0) {
                    handleFetchFormats();
                  }
                }}
              >
                <Settings size={16} />
                <span>{showAdvanced ? 'Hide Custom Format Panel' : 'Show Advanced Format Panel'}</span>
              </button>
            </div>

            {/* Advanced Panel */}
            {showAdvanced && (
              <div className="advanced-panel">
                <div className="section-title">
                  <List size={18} />
                  <span>Custom Formats Stream Selection</span>
                </div>
                
                <div className="advanced-actions">
                  <button 
                    className="btn-secondary" 
                    onClick={handleFetchFormats}
                    disabled={formatsLoading || !url}
                  >
                    {formatsLoading ? (
                      <>
                        <Loader2 className="animate-spin" size={16} />
                        Scanning video...
                      </>
                    ) : (
                      <>
                        <RefreshCw size={16} />
                        Fetch Streams List
                      </>
                    )}
                  </button>
                </div>

                {formatsError && (
                  <div style={{
                    color: 'var(--accent-red)',
                    fontSize: '0.9rem',
                    background: 'rgba(239, 68, 68, 0.05)',
                    padding: '0.8rem',
                    borderRadius: '8px',
                    marginBottom: '1rem',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '0.5rem'
                  }}>
                    <AlertCircle size={16} />
                    <span>{formatsError}</span>
                  </div>
                )}

                {formats.length > 0 && (
                  <div className="formats-table-wrapper">
                    <table className="formats-table">
                      <thead>
                        <tr>
                          <th>ID</th>
                          <th>Type</th>
                          <th>Extension</th>
                          <th>Resolution / Quality</th>
                          <th>File Size</th>
                          <th>Bitrate</th>
                          <th>Download</th>
                        </tr>
                      </thead>
                      <tbody>
                        {formats.map((f) => {
                          const type = getFormatType(f);
                          return (
                            <tr key={f.format_id} style={{
                              background: selectedFormatId === f.format_id ? 'rgba(168, 85, 247, 0.05)' : 'transparent'
                            }}>
                              <td style={{ fontWeight: 600 }}>{f.format_id}</td>
                              <td>
                                <span className={`badge badge-${type}`}>
                                  {type === 'both' ? 'Video+Audio' : type === 'video' ? 'Video Only' : 'Audio Only'}
                                </span>
                              </td>
                              <td style={{ fontFamily: 'var(--font-mono)' }}>{f.ext}</td>
                              <td>{f.resolution} {f.format_note && `(${f.format_note})`}</td>
                              <td>{formatBytes(f.filesize)}</td>
                              <td>{f.tbr ? `${Math.round(f.tbr)} kbps` : 'unknown'}</td>
                              <td>
                                <button 
                                  className="btn-icon"
                                  title={`Download format ${f.format_id}`}
                                  onClick={() => {
                                    setSelectedFormatId(f.format_id);
                                    handleStartDownload(f.format_id);
                                  }}
                                >
                                  <ArrowRight size={14} />
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </main>
    </div>
  );
}

export default App;
