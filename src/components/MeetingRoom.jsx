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
  const [localScreenShareEnabled, setLocalScreenShareEnabled] = useState(false);
  const [screenShares, setScreenShares] = useState([]);
  const [isOwner, setIsOwner] = useState(false);

  const roomRef = useRef(null);
  const stompRef = useRef(null);
  const stompSubIdRef = useRef(null);
  const stompMeetingSubIdRef = useRef(null);
  const meetingEndedRef = useRef(false);

  const updateParticipants = () => {
    if (!roomRef.current) return;

    // 1. Remote participants camera & mic mapping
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
        cameraEnabled: p.isCameraEnabled,
        microphoneEnabled: p.isMicrophoneEnabled,
      };
    });
    setRemoteParticipants(parts);

    // 2. Active screen-share tracks (local and remote)
    const shares = [];

    // Local screen share track
    const local = roomRef.current.localParticipant;
    const localScreenPub = local.getTrackPublication(Track.Source.ScreenShare);
    if (localScreenPub?.track) {
      shares.push({
        identity: localParticipant || userId || 'You',
        sid: 'local-screen',
        isLocal: true,
        track: localScreenPub.track,
      });
    }

    // Remote screen share tracks
    Array.from(roomRef.current.remoteParticipants.values()).forEach(p => {
      const screenPub = p.getTrackPublication(Track.Source.ScreenShare);
      if (screenPub?.isSubscribed && screenPub.track) {
        shares.push({
          identity: p.identity,
          sid: `${p.sid}-screen`,
          isLocal: false,
          track: screenPub.track,
        });
      }
    });

    setScreenShares(shares);
  };

  const cleanUpWebsocket = () => {
    if (stompRef.current) {
      if (stompSubIdRef.current) {
        stompRef.current.unsubscribe(stompSubIdRef.current);
        stompSubIdRef.current = null;
      }
      if (stompMeetingSubIdRef.current) {
        stompRef.current.unsubscribe(stompMeetingSubIdRef.current);
        stompMeetingSubIdRef.current = null;
      }
      stompRef.current.disconnect();
      stompRef.current = null;
    }
  };

  const handleMeetingEnded = () => {
    if (meetingEndedRef.current) return;
    meetingEndedRef.current = true;

    // 1. Clean up STOMP
    cleanUpWebsocket();

    // 2. Disconnect from LiveKit room
    if (roomRef.current) {
      roomRef.current.removeAllListeners();
      roomRef.current.disconnect();
      roomRef.current = null;
    }

    // 3. Reset state for meeting ended
    setRoomName('');
    setLocalParticipant('');
    setCameraEnabled(false);
    setMicrophoneEnabled(false);
    setVideoTrack(null);
    setRemoteParticipants([]);
    setScreenShares([]);
    setLocalScreenShareEnabled(false);
    setIsOwner(false);
    setSuccess('');
    setError('');
    setStatus('MeetingEnded');
  };

  // Automatically disconnect and clean up on component unmount
  useEffect(() => {
    return () => {
      if (roomRef.current) {
        roomRef.current.disconnect();
      }
      cleanUpWebsocket();
    };
  }, []);

  const handleJoin = async (e) => {
    e.preventDefault();
    if (!meetingId || !userId) {
      setError('Both Meeting ID and User ID are required.');
      return;
    }

    meetingEndedRef.current = false;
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
        setScreenShares([]);
        setLocalScreenShareEnabled(false);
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
      room.on(RoomEvent.LocalTrackPublished, updateParticipants);
      room.on(RoomEvent.LocalTrackUnpublished, (publication) => {
        if (publication.source === Track.Source.ScreenShare) {
          setLocalScreenShareEnabled(false);
        }
        updateParticipants();
      });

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

        // Fetch meeting and room details to determine if current user is owner
        let roomIdVal = null;
        try {
          const meetRes = await fetch(
            `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}?userId=${encodeURIComponent(userId)}`
          );
          if (meetRes.ok) {
            const meetData = await meetRes.json();
            roomIdVal = meetData.roomId;
            if (meetData.roomId) {
              const roomRes = await fetch(
                `http://localhost:8080/api/rooms/${encodeURIComponent(meetData.roomId)}`
              );
              if (roomRes.ok) {
                const roomData = await roomRes.json();
                setIsOwner(roomData.ownerId.toString() === userId.toString());
              }
            }
          }
        } catch (ownerErr) {
          console.error("Failed to determine meeting owner:", ownerErr);
        }

        // Initialize STOMP WebSocket client
        const stomp = new StompClient('ws://localhost:8080/ws');
        stompRef.current = stomp;
        stomp.onConnect = () => {
          console.log("STOMP WebSocket connected");
          const subId = stomp.subscribe(`/topic/meeting/${meetingId}/participant-events`, (event) => {
            console.log("Received participant event:", event);
            if (event.type === 'KICKED') {
              if (String(event.userId) === String(userId)) {
                setError('You were removed from the meeting.');
                if (roomRef.current) {
                  roomRef.current.disconnect();
                  roomRef.current = null;
                }
                setRoomName('');
                setLocalParticipant('');
                setCameraEnabled(false);
                setMicrophoneEnabled(false);
                setVideoTrack(null);
                setRemoteParticipants([]);
                setScreenShares([]);
                setLocalScreenShareEnabled(false);
                setIsOwner(false);
                setStatus('Disconnected');

                if (stompRef.current) {
                  stompRef.current.disconnect();
                  stompRef.current = null;
                }
                stompSubIdRef.current = null;
              }
            }
          });
          stompSubIdRef.current = subId;

          // Subscribe to meeting status channel
          if (roomIdVal) {
            const meetingSubId = stomp.subscribe(`/topic/rooms/${roomIdVal}/meetings`, (event) => {
              console.log("Received meeting status event:", event);
              if (event && String(event.meetingId) === String(meetingId)) {
                if (event.status === 'ENDED') {
                  handleMeetingEnded();
                }
              }
            });
            stompMeetingSubIdRef.current = meetingSubId;
          }
        };
        stomp.connect();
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

      // Clean up STOMP websocket connection
      cleanUpWebsocket();

      // 3. Clear state and show success
      setRoomName('');
      setLocalParticipant('');
      setCameraEnabled(false);
      setMicrophoneEnabled(false);
      setVideoTrack(null);
      setRemoteParticipants([]);
      setScreenShares([]);
      setLocalScreenShareEnabled(false);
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

  const handleEndMeeting = async () => {
    if (loading) return;
    setLoading(true);
    setError('');
    setSuccess('');
    setStatus('Ending meeting...');

    try {
      const response = await fetch(
        `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}/end?userId=${encodeURIComponent(userId)}`,
        {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
        }
      );

      if (!response.ok) {
        throw new Error(`Spring Boot end meeting error: ${response.status} ${response.statusText}`);
      }

      setSuccess('Meeting end request sent');
      setStatus('Waiting for meeting to end...');
    } catch (err) {
      console.error('End meeting failed:', err);
      setError(err.message || 'Failed to end the meeting. Please try again.');
      setStatus('Connected to LiveKit');
    } finally {
      setLoading(false);
    }
  };

  const handleDisconnect = () => {
    if (roomRef.current) {
      roomRef.current.disconnect();
      roomRef.current = null;
    }
    cleanUpWebsocket();
    setSuccess('Disconnected');
    setCameraEnabled(false);
    setMicrophoneEnabled(false);
    setVideoTrack(null);
    setRemoteParticipants([]);
    setScreenShares([]);
    setLocalScreenShareEnabled(false);
    setStatus('Disconnected');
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

  const toggleScreenShare = async () => {
    if (!roomRef.current) return;
    try {
      const targetState = !localScreenShareEnabled;
      await roomRef.current.localParticipant.setScreenShareEnabled(targetState);
      setLocalScreenShareEnabled(targetState);
      setError('');
    } catch (err) {
      console.error("Failed to toggle screen share:", err);
      if (err.name === 'NotAllowedError' || err.message?.includes('Permission denied')) {
        setError('Screen sharing permission was denied or cancelled.');
      } else {
        setError(err.message || 'Failed to start screen sharing.');
      }
      setLocalScreenShareEnabled(false);
    }
  };

  const handleKick = async (participantUserId) => {
    if (loading) return;
    setLoading(true);
    setError('');
    setSuccess('');
    try {
      const response = await fetch(
        `http://localhost:8080/api/meetings/${encodeURIComponent(meetingId)}/participants/${encodeURIComponent(participantUserId)}?userId=${encodeURIComponent(userId)}`,
        {
          method: 'DELETE',
        }
      );
      if (!response.ok) {
        const text = await response.text();
        throw new Error(text || `Kick API error: ${response.status}`);
      }
      setSuccess('Participant removed');
    } catch (err) {
      console.error("Failed to kick participant:", err);
      setError(err.message || 'Failed to kick participant.');
    } finally {
      setLoading(false);
    }
  };

  const isConnected =
    status === 'Connected to LiveKit' ||
    status === 'Recording attendance...' ||
    status === 'Joined meeting successfully' ||
    status === 'Ending meeting...' ||
    status === 'Waiting for meeting to end...';

  const allParticipants = [];
  if (roomRef.current) {
    allParticipants.push({
      identity: localParticipant || userId || 'You',
      sid: 'local',
      isLocal: true,
      videoTrack: videoTrack,
      cameraEnabled: cameraEnabled,
      microphoneEnabled: microphoneEnabled,
    });
  }
  allParticipants.push(...remoteParticipants);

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

        {status === 'MeetingEnded' ? (
          <div className="meeting-ended-container" style={{ textAlign: 'center', padding: '40px 20px' }}>
            <h3 className="meeting-ended-title" style={{ fontSize: '24px', fontWeight: 'bold', marginBottom: '15px', color: '#e0e0e0' }}>MEETING ENDED</h3>
            <p className="meeting-ended-text" style={{ fontSize: '16px', color: '#a0a0a0', marginBottom: '30px' }}>This meeting has ended.</p>
            <button
              id="btn-back-lobby"
              onClick={() => {
                setStatus('Disconnected');
                setError('');
                setSuccess('');
              }}
              className="btn btn-primary btn-back"
              style={{ minWidth: '120px' }}
            >
              Back
            </button>
          </div>
        ) : status === 'Disconnected' ? (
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
                    status === 'Leaving meeting...' ||
                    status === 'Ending meeting...'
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
              <div className="participants-grid" data-count={allParticipants.length}>
                {allParticipants.map(p => (
                  <ParticipantTile
                    key={p.sid || p.identity}
                    participant={p}
                    isOwner={isOwner}
                    onKick={handleKick}
                    loading={loading}
                  />
                ))}
              </div>
            )}

            {isConnected && (
              <div className="media-controls">
                <button
                  type="button"
                  onClick={toggleMicrophone}
                  className={`btn-media ${microphoneEnabled ? 'media-on' : 'media-off'}`}
                  disabled={loading}
                >
                  {microphoneEnabled ? '🎙️ Microphone On' : '🔇 Microphone Off'}
                </button>

                <button
                  type="button"
                  onClick={toggleCamera}
                  className={`btn-media ${cameraEnabled ? 'media-on' : 'media-off'}`}
                  disabled={loading}
                >
                  {cameraEnabled ? '📷 Camera On' : '📷 Camera Off'}
                </button>

                <button
                  type="button"
                  onClick={toggleScreenShare}
                  className={`btn-media ${localScreenShareEnabled ? 'media-on' : 'media-off'}`}
                  disabled={loading}
                >
                  {localScreenShareEnabled ? '🖥️ Stop Sharing' : '🖥️ Share Screen'}
                </button>
              </div>
            )}

            {isConnected && screenShares.length > 0 && (
              <div className="screen-shares-section">
                <h3>Screen Shares</h3>
                <div className="screen-shares-grid">
                  {screenShares.map(s => (
                    <ScreenShareTile key={s.sid} share={s} />
                  ))}
                </div>
              </div>
            )}

            <div className="button-group">
              {isOwner ? (
                <button
                  onClick={handleEndMeeting}
                  className="btn btn-danger btn-end-meeting"
                  disabled={loading}
                >
                  {loading && status === 'Ending meeting...' ? (
                    <>
                      <span className="spinner"></span> Ending...
                    </>
                  ) : (
                    'End Meeting'
                  )}
                </button>
              ) : (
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
              )}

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

function ParticipantTile({ participant, isOwner, onKick, loading }) {
  const videoRef = useRef(null);
  const audioRef = useRef(null);

  const { videoTrack, audioTrack, identity, isLocal, cameraEnabled, microphoneEnabled } = participant;

  // Attach video track
  useEffect(() => {
    if (videoTrack && videoRef.current) {
      videoTrack.attach(videoRef.current);
      return () => {
        videoTrack.detach(videoRef.current);
      };
    }
  }, [videoTrack]);

  // Attach audio track (only for remote participants)
  useEffect(() => {
    if (!isLocal && audioTrack && audioRef.current) {
      audioTrack.attach(audioRef.current);
      return () => {
        audioTrack.detach(audioRef.current);
      };
    }
  }, [isLocal, audioTrack]);

  return (
    <div className={`participant-tile ${isLocal ? 'local-participant-tile' : ''}`}>
      <div className="video-wrapper">
        {cameraEnabled && videoTrack ? (
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted={isLocal}
            className={isLocal ? "local-video" : "remote-video"}
          />
        ) : (
          <div className="video-placeholder">
            <span className="placeholder-icon">👤</span>
            <span className="placeholder-text">Camera Off</span>
          </div>
        )}
      </div>

      {!isLocal && audioTrack && (
        <audio ref={audioRef} autoPlay />
      )}

      <div className="participant-info-bar">
        <span className="mic-status-icon">
          {microphoneEnabled ? '🎙️' : '🔇'}
        </span>
        <span className="participant-name">
          {identity} {isLocal && '(You)'}
        </span>
      </div>

      {isOwner && !isLocal && (
        <button
          type="button"
          onClick={() => onKick(identity)}
          className="btn-kick"
          disabled={loading}
        >
          Kick
        </button>
      )}
    </div>
  );
}

function ScreenShareTile({ share }) {
  const videoRef = useRef(null);
  const { track, identity, isLocal } = share;

  useEffect(() => {
    if (track && videoRef.current) {
      track.attach(videoRef.current);
      return () => {
        track.detach(videoRef.current);
      };
    }
  }, [track]);

  return (
    <div className="screen-share-card">
      <div className="screen-video-wrapper">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted={isLocal}
          className="screen-share-video"
        />
      </div>
      <div className="screen-share-info-bar">
        <span className="screen-share-label">🖥️ {identity}'s Screen</span>
      </div>
    </div>
  );
}

class StompClient {
  constructor(url) {
    this.url = url;
    this.ws = null;
    this.connected = false;
    this.subscriptions = new Map();
    this.onConnect = null;
    this.onDisconnect = null;
  }

  connect() {
    this.ws = new WebSocket(this.url);
    this.ws.onopen = () => {
      const frame = "CONNECT\naccept-version:1.1,1.2\nheart-beat:10000,10000\n\n\u0000";
      this.ws.send(frame);
    };

    this.ws.onmessage = (event) => {
      const data = event.data.replace(/\r\n/g, '\n');
      const lines = data.split('\n');
      const command = lines[0].trim();

      if (command === 'CONNECTED') {
        this.connected = true;
        this.subscriptions.forEach((sub, subId) => {
          const frame = `SUBSCRIBE\nid:${subId}\ndestination:${sub.destination}\nack:auto\n\n\u0000`;
          this.ws.send(frame);
        });
        if (this.onConnect) this.onConnect();
      } else if (command === 'MESSAGE') {
        let i = 1;
        const headers = {};
        while (i < lines.length && lines[i].trim() !== '') {
          const line = lines[i];
          const colonIdx = line.indexOf(':');
          if (colonIdx !== -1) {
            const name = line.substring(0, colonIdx).trim();
            const value = line.substring(colonIdx + 1).trim();
            headers[name] = value;
          }
          i++;
        }
        const bodyStart = data.indexOf('\n\n') + 2;
        const bodyEnd = data.lastIndexOf('\u0000');
        const body = data.substring(bodyStart, bodyEnd !== -1 ? bodyEnd : data.length).trim();
        
        const subId = headers['subscription'];
        const sub = this.subscriptions.get(subId);
        if (sub && sub.callback) {
          try {
            sub.callback(JSON.parse(body));
          } catch (e) {
            sub.callback(body);
          }
        }
      }
    };

    this.ws.onclose = () => {
      this.connected = false;
      if (this.onDisconnect) this.onDisconnect();
    };

    this.ws.onerror = (err) => {
      console.error("STOMP WebSocket error:", err);
    };
  }

  subscribe(destination, callback) {
    const subId = 'sub-' + Math.random().toString(36).substring(2, 11);
    this.subscriptions.set(subId, { destination, callback });
    if (this.connected && this.ws.readyState === WebSocket.OPEN) {
      const frame = `SUBSCRIBE\nid:${subId}\ndestination:${destination}\nack:auto\n\n\u0000`;
      this.ws.send(frame);
    }
    return subId;
  }

  unsubscribe(subId) {
    this.subscriptions.delete(subId);
    if (this.connected && this.ws.readyState === WebSocket.OPEN) {
      const frame = `UNSUBSCRIBE\nid:${subId}\n\n\u0000`;
      this.ws.send(frame);
    }
  }

  disconnect() {
    if (this.ws) {
      this.ws.close();
    }
  }
}
