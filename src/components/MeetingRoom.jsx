import React, { useState, useRef, useEffect } from 'react';
import { Room, RoomEvent, Track } from 'livekit-client';

export default function MeetingRoom() {
  const [meetingId, setMeetingId] = useState('');
  const [userId, setUserId] = useState('');
  const [status, setStatus] = useState('Disconnected');
  const [roomName, setRoomName] = useState('');
  const [localParticipant, setLocalParticipant] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loading, setLoading] = useState(false);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [microphoneEnabled, setMicrophoneEnabled] = useState(false);
  const [videoTrack, setVideoTrack] = useState(null);
  const [remoteParticipants, setRemoteParticipants] = useState([]);

  const roomRef = useRef(null);
  const videoRef = useRef(null);

  const updateParticipants = () => {
    if (!roomRef.current) return;
    const parts = Array.from(roomRef.current.remoteParticipants.values()).map(p => {
      const videoPub = p.getTrackPublication(Track.Source.Camera);
      const videoTrack = videoPub?.isSubscribed ? videoPub.videoTrack : null;

      const audioPub = p.getTrackPublication(Track.Source.Microphone);
      const audioTrack = audioPub?.isSubscribed ? audioPub.audioTrack : null;

      return {
        identity: p.identity,
        sid: p.sid,
        videoTrack,
        audioTrack,
        cameraEnabled: videoPub?.isEnabled ?? false,
      };
    });
    setRemoteParticipants(parts);
  };

  // Automatically disconnect and clean up on component unmount
  useEffect(() => {
    return () => {
      if (roomRef.current) {
        roomRef.current.disconnect();
      }
    };
  }, []);

  const handleJoin = async (e) => {
    e.preventDefault();
    if (!meetingId || !userId) {
      setError('Both Meeting ID and User ID are required.');
      return;
    }

    setError('');
    setSuccess('');
    setLoading(true);
    setStatus('Requesting meeting access...');

    try {
      // 1. Call the Spring Boot backend API to get server URL and token
      const response = await fetch(
        `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}/join?userId=${encodeURIComponent(userId)}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error(`Spring Boot API error: ${response.status} ${response.statusText}`);
      }

      const data = await response.json();
      if (!data.liveKitUrl || !data.token) {
        throw new Error('Invalid token response from server.');
      }

      // 2. Initialize and configure LiveKit room
      const room = new Room();
      roomRef.current = room;

      // Set up event listeners
      room.on(RoomEvent.Connected, () => {
        setRoomName(room.name);
        setLocalParticipant(room.localParticipant?.identity || userId);
        updateParticipants();
      });

      room.on(RoomEvent.Disconnected, () => {
        setStatus('Disconnected');
        setRoomName('');
        setLocalParticipant('');
        setCameraEnabled(false);
        setMicrophoneEnabled(false);
        setVideoTrack(null);
        setRemoteParticipants([]);
        roomRef.current = null;
      });

      room.on(RoomEvent.ParticipantConnected, updateParticipants);
      room.on(RoomEvent.ParticipantDisconnected, updateParticipants);
      room.on(RoomEvent.TrackSubscribed, updateParticipants);
      room.on(RoomEvent.TrackUnsubscribed, updateParticipants);
      room.on(RoomEvent.TrackMuted, updateParticipants);
      room.on(RoomEvent.TrackUnmuted, updateParticipants);
      room.on(RoomEvent.TrackPublished, updateParticipants);
      room.on(RoomEvent.TrackUnpublished, updateParticipants);

      // 3. Connect to LiveKit Server
      setStatus('Connecting to LiveKit...');
      await room.connect(data.liveKitUrl, data.token);

      // Successfully connected to LiveKit
      setStatus('Connected to LiveKit');
      setRoomName(room.name);
      setLocalParticipant(room.localParticipant?.identity || userId);

      // Enable local camera and microphone
      let camPermissionError = '';
      let micPermissionError = '';

      try {
        await room.localParticipant.setCameraEnabled(true);
        setCameraEnabled(true);
        const track = room.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack;
        setVideoTrack(track);
      } catch (camErr) {
        console.error("Camera permission denied:", camErr);
        camPermissionError = "Camera permission was denied.";
        setCameraEnabled(false);
        setVideoTrack(null);
      }

      try {
        await room.localParticipant.setMicrophoneEnabled(true);
        setMicrophoneEnabled(true);
      } catch (micErr) {
        console.error("Microphone permission denied:", micErr);
        micPermissionError = "Microphone permission was denied.";
        setMicrophoneEnabled(false);
      }

      if (camPermissionError && micPermissionError) {
        setError("Both camera and microphone permissions were denied.");
      } else if (camPermissionError) {
        setError(camPermissionError);
      } else if (micPermissionError) {
        setError(micPermissionError);
      }

      // 4. Record attendance on Spring Boot backend
      setStatus('Recording attendance...');
      try {
        const connectedResponse = await fetch(
          `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}/connected?userId=${encodeURIComponent(userId)}`,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
          }
        );

        if (!connectedResponse.ok) {
          throw new Error(`Attendance API error: ${connectedResponse.status} ${connectedResponse.statusText}`);
        }

        setStatus('Joined meeting successfully');
      } catch (attendanceErr) {
        console.error('Attendance recording failed:', attendanceErr);
        setError('LiveKit connected, but attendance could not be recorded.');
        setStatus('Connected to LiveKit');
      }

    } catch (err) {
      console.error('Connection failed:', err);
      setError(err.message || 'An unknown error occurred while connecting.');
      setStatus('Disconnected');
      if (roomRef.current) {
        roomRef.current.disconnect();
        roomRef.current = null;
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLeave = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    setSuccess('');
    setStatus('Leaving meeting...');

    try {
      // 1. Call the Spring Boot backend API to record leftTime
      const response = await fetch(
        `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}/leave?userId=${encodeURIComponent(userId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error(`Spring Boot leave error: ${response.status} ${response.statusText}`);
      }

      // 2. Disconnect from LiveKit room
      if (roomRef.current) {
        roomRef.current.disconnect();
        roomRef.current = null;
      }

      // 3. Clear state and show success
      setRoomName('');
      setLocalParticipant('');
      setCameraEnabled(false);
      setMicrophoneEnabled(false);
      setVideoTrack(null);
      setRemoteParticipants([]);
      setSuccess('Left meeting');
      setStatus('Disconnected');
    } catch (err) {
      console.error('Leave failed:', err);
      setError(err.message || 'Failed to leave the meeting. Please try again.');
      setStatus('Connected to LiveKit');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = () => {
    if (roomRef.current) {
      roomRef.current.disconnect();
    }
    setSuccess('Disconnected');
    setCameraEnabled(false);
    setMicrophoneEnabled(false);
    setVideoTrack(null);
    setRemoteParticipants([]);
  };

  const toggleMicrophone = async () => {
    if (!roomRef.current) return;
    try {
      const targetState = !microphoneEnabled;
      await roomRef.current.localParticipant.setMicrophoneEnabled(targetState);
      setMicrophoneEnabled(targetState);
      setError(prev => prev === "Microphone permission was denied." ? "" : prev);
    } catch (err) {
      console.error("Failed to toggle microphone:", err);
      setError("Microphone permission was denied.");
    }
  };

  const toggleCamera = async () => {
    if (!roomRef.current) return;
    try {
      const targetState = !cameraEnabled;
      await roomRef.current.localParticipant.setCameraEnabled(targetState);
      setCameraEnabled(targetState);
      if (targetState) {
        const track = roomRef.current.localParticipant.getTrackPublication(Track.Source.Camera)?.videoTrack;
        setVideoTrack(track);
        setError(prev => prev === "Camera permission was denied." ? "" : prev);
      } else {
        setVideoTrack(null);
      }
    } catch (err) {
      console.error("Failed to toggle camera:", err);
      setError("Camera permission was denied.");
      setCameraEnabled(false);
      setVideoTrack(null);
    }
  };

  // Effect to attach/detach the video track to the video element
  useEffect(() => {
    if (videoTrack && videoRef.current) {
      videoTrack.attach(videoRef.current);
      return () => {
        videoTrack.detach(videoRef.current);
      };
    }
  }, [videoTrack]);

  const isConnected =
    status === 'Connected to LiveKit' ||
    status === 'Recording attendance...' ||
    status === 'Joined meeting successfully';

  return (
    <div className="test-panel-container">
      <div className="test-card">
        <header className="test-header">
          <div className="pulse-indicator" data-status={status}></div>
          <h2>LiveKit Integration Test</h2>
          <p className="subtitle">Virtual Classroom WebRTC Sandbox</p>
        </header>

        {error && (
          <div className="error-alert">
            <span className="error-icon">⚠️</span>
            <div className="error-text">{error}</div>
          </div>
        )}

        {success && (
          <div className="success-alert">
            <span className="success-icon">✅</span>
            <div className="success-text">{success}</div>
          </div>
        )}

        {status === 'Disconnected' ? (
          <form onSubmit={handleJoin} className="test-form">
            <div className="form-group">
              <label htmlFor="meetingId">Meeting ID</label>
              <input
                id="meetingId"
                type="text"
                value={meetingId}
                onChange={(e) => setMeetingId(e.target.value)}
                placeholder="e.g. 13"
                disabled={loading}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="userId">User ID</label>
              <input
                id="userId"
                type="text"
                value={userId}
                onChange={(e) => setUserId(e.target.value)}
                placeholder="e.g. 2"
                disabled={loading}
                required
              />
            </div>

            <button
              type="submit"
              className="btn btn-primary"
              disabled={loading}
            >
              {loading ? (
                <>
                  <span className="spinner"></span> Connecting...
                </>
              ) : (
                'Join Meeting'
              )}
            </button>
          </form>
        ) : (
          <div className="connection-info">
            <div className="info-grid">
              <div className="info-item">
                <span className="info-label">Status</span>
                <span className="info-value status-highlight" data-status={status}>
                  {loading && (
                    status === 'Requesting meeting access...' || 
                    status === 'Connecting to LiveKit...' || 
                    status === 'Recording attendance...' ||
                    status === 'Leaving meeting...'
                  ) && (
                    <span className="spinner small-spinner"></span>
                  )}
                  {status}
                </span>
              </div>
              
              {isConnected && (
                <>
                  <div className="info-item">
                    <span className="info-label">Room</span>
                    <span className="info-value font-mono">{roomName}</span>
                  </div>
                  <div className="info-item">
                    <span className="info-label">Local Participant</span>
                    <span className="info-value font-mono">{localParticipant}</span>
                  </div>
                </>
              )}
            </div>

            {isConnected && (
              <div className="local-media-sandbox">
                <div className="video-wrapper">
                  {cameraEnabled && videoTrack ? (
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="local-video"
                    />
                  ) : (
                    <div className="video-placeholder">
                      <span className="placeholder-icon">📷</span>
                      <span className="placeholder-text">Camera Off</span>
                    </div>
                  )}
                </div>

                <div className="media-controls">
                  <button
                    type="button"
                    onClick={toggleMicrophone}
                    className={`btn-media ${microphoneEnabled ? 'media-on' : 'media-off'}`}
                    disabled={loading}
                  >
                    {microphoneEnabled ? '🎙 Microphone On' : '🔇 Microphone Off'}
                  </button>

                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={`btn-media ${cameraEnabled ? 'media-on' : 'media-off'}`}
                    disabled={loading}
                  >
                    {cameraEnabled ? '📷 Camera On' : '📷 Camera Off'}
                  </button>
                </div>
              </div>
            )}

            {isConnected && (
              <div className="remote-participants-section">
                <h3>Remote Participants</h3>
                {remoteParticipants.length === 0 ? (
                  <p className="no-participants">No other participants in the room.</p>
                ) : (
                  <div className="remote-participants-grid">
                    {remoteParticipants.map(p => (
                      <RemoteParticipantView key={p.sid || p.identity} participant={p} />
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="button-group">
              <button
                onClick={handleLeave}
                className="btn btn-primary"
                disabled={loading}
              >
                {loading && status === 'Leaving meeting...' ? (
                  <>
                    <span className="spinner"></span> Leaving...
                  </>
                ) : (
                  'Leave Meeting'
                )}
              </button>

              <button
                onClick={handleDisconnect}
                className="btn btn-danger"
                disabled={loading}
              >
                Disconnect
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function RemoteParticipantView({ participant }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  const { videoTrack, audioTrack, identity } = participant;

  // Attach video track
  useEffect(() => {
    if (videoTrack && videoRef.current) {
      videoTrack.attach(videoRef.current);
      return () => {
        videoTrack.detach(videoRef.current);
      };
    }
  }, [videoTrack]);

  // Attach audio track
  useEffect(() => {
    if (audioTrack && audioRef.current) {
      audioTrack.attach(audioRef.current);
      return () => {
        audioTrack.detach(audioRef.current);
      };
    }
  }, [audioTrack]);

  return (
    <div className="remote-participant-card">
      <div className="video-wrapper">
        {videoTrack ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            className="remote-video"
          />
        ) : (
          <div className="video-placeholder">
            <span className="placeholder-icon">📷</span>
            <span className="placeholder-text">Camera Off</span>
          </div>
        )}
      </div>
      {audioTrack && (
        <audio ref={audioRef} autoPlay />
      )}
      <div className="participant-info">
        <span className="participant-identity">{identity}</span>
      </div>
    </div>
  );
}
