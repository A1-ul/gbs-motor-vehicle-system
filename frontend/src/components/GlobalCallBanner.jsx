import React, { useEffect, useRef, useState } from 'react';
import { PhoneCall, PhoneOff, Video, Users, Volume2 } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../context/AuthContext';

export default function GlobalCallBanner({ socket }) {
  const { user } = useAuth();
  const [incomingCall, setIncomingCall] = useState(null);
  const [outgoingCall, setOutgoingCall] = useState(null);
  const [activeCall, setActiveCall] = useState(null);

  const ringIntervalRef = useRef(null);
  const audioCtxRef = useRef(null);

  const stopRingAudio = () => {
    if (ringIntervalRef.current) {
      clearInterval(ringIntervalRef.current);
      ringIntervalRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        audioCtxRef.current.close();
      } catch {}
      audioCtxRef.current = null;
    }
  };

  const playDualToneRing = () => {
    stopRingAudio();
    const triggerPulse = () => {
      try {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const osc1 = ctx.createOscillator();
        const osc2 = ctx.createOscillator();
        const gain = ctx.createGain();
        osc1.frequency.value = 440;
        osc2.frequency.value = 480;
        gain.gain.value = 0.04;
        osc1.connect(gain);
        osc2.connect(gain);
        gain.connect(ctx.destination);
        osc1.start();
        osc2.start();
        setTimeout(() => {
          try {
            osc1.stop();
            osc2.stop();
            ctx.close();
          } catch {}
        }, 650);
      } catch {
        // Ignore in headless environments without AudioContext
      }
    };
    triggerPulse();
    ringIntervalRef.current = setInterval(triggerPulse, 2600);
  };

  const speakIncomingAnnouncement = (callerName, callMode) => {
    try {
      if (typeof window === 'undefined' || !window.speechSynthesis) return;
      window.speechSynthesis.cancel();
      const label = callMode === 'VOICE' ? 'voice' : 'video';
      const utter = new SpeechSynthesisUtterance(`You have an incoming ${label} call from ${callerName}`);
      utter.rate = 0.98;
      window.speechSynthesis.speak(utter);
    } catch {
      // Ignore if speech synthesis unavailable
    }
  };

  useEffect(() => {
    if (!socket || !user) return undefined;

    const onIncoming = (payload) => {
      if (!payload) return;
      if (String(payload.callerUserId) === String(user.id)) {
        setOutgoingCall(payload);
        playDualToneRing();
        return;
      }
      if (!payload.calleeUserId || String(payload.calleeUserId) === String(user.id)) {
        setIncomingCall(payload);
        playDualToneRing();
        speakIncomingAnnouncement(payload.callerName || 'Colleague', payload.callMode);
      }
    };

    const onSupportCallIncoming = (payload) => {
      if (!payload) return;
      setIncomingCall({
        ...payload,
        isSupportCall: true
      });
      playDualToneRing();
      speakIncomingAnnouncement(payload.callerName || 'GBS Platform Support', payload.callMode);
    };

    const onConferenceIncoming = (payload) => {
      if (!payload || String(payload.hostUserId) === String(user.id)) return;
      setIncomingCall({
        ...payload,
        callerName: payload.hostName,
        isConference: true
      });
      playDualToneRing();
      speakIncomingAnnouncement(payload.hostName || 'Team Conference', payload.callMode);
    };

    const onParticipantsUpdated = (payload) => {
      if (!payload) return;
      setActiveCall((prev) => {
        if (!prev || prev.roomCode !== payload.roomCode) return prev;
        return { ...prev, participants: payload.participants || [] };
      });
    };

    const onAnswered = (payload) => {
      stopRingAudio();
      setIncomingCall(null);
      setOutgoingCall(null);
      setActiveCall((prev) => ({
        ...(prev || {}),
        ...payload,
        participants: payload?.participants || prev?.participants || []
      }));
    };

    const onEnded = () => {
      stopRingAudio();
      setIncomingCall(null);
      setOutgoingCall(null);
      setActiveCall(null);
    };

    socket.on('call:incoming', onIncoming);
    socket.on('call:answered', onAnswered);
    socket.on('call:ended', onEnded);
    socket.on('support:call-incoming', onSupportCallIncoming);
    socket.on('support:call-answered', onAnswered);
    socket.on('support:call-ended', onEnded);
    socket.on('conference:incoming', onConferenceIncoming);
    socket.on('conference:participants-updated', onParticipantsUpdated);

    const onLocalInitiate = (ev) => {
      if (ev?.detail) {
        setOutgoingCall(ev.detail);
        playDualToneRing();
      }
    };
    window.addEventListener('gbs:outgoing-call-started', onLocalInitiate);

    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:answered', onAnswered);
      socket.off('call:ended', onEnded);
      socket.off('support:call-incoming', onSupportCallIncoming);
      socket.off('support:call-answered', onAnswered);
      socket.off('support:call-ended', onEnded);
      socket.off('conference:incoming', onConferenceIncoming);
      socket.off('conference:participants-updated', onParticipantsUpdated);
      window.removeEventListener('gbs:outgoing-call-started', onLocalInitiate);
      stopRingAudio();
    };
  }, [socket, user]);

  const handleAnswer = async () => {
    stopRingAudio();
    try {
      if (incomingCall?.isConference && incomingCall?.roomCode) {
        const res = await apiRequest(`/consultations/conferences/${encodeURIComponent(incomingCall.roomCode)}/join`, {
          method: 'POST',
          body: {}
        });
        setActiveCall({
          isConference: true,
          roomCode: incomingCall.roomCode,
          callMode: incomingCall.callMode,
          participants: res.participants || []
        });
        setIncomingCall(null);
        return;
      }
      if (incomingCall?.isSupportCall && incomingCall?.callUid) {
        const res = await apiRequest(`/tenants/me/developer-support/calls/${encodeURIComponent(incomingCall.callUid)}/answer`, {
          method: 'POST',
          body: {}
        });
        setActiveCall({
          isSupportCall: true,
          callUid: incomingCall.callUid,
          roomCode: incomingCall.roomCode,
          callMode: incomingCall.callMode,
          participants: res.participants || []
        });
        setIncomingCall(null);
        return;
      }
      if (!incomingCall?.callUid) return;
      const res = await apiRequest(`/consultations/calls/${encodeURIComponent(incomingCall.callUid)}/answer`, {
        method: 'POST',
        body: {}
      });
      setActiveCall({
        callUid: incomingCall.callUid,
        roomCode: incomingCall.roomCode,
        callMode: incomingCall.callMode,
        participants: res.participants || []
      });
      setIncomingCall(null);
    } catch {
      setIncomingCall(null);
    }
  };

  const handleDeclineOrEnd = async (callObj, status = 'ENDED') => {
    stopRingAudio();
    if (callObj?.isConference && callObj?.roomCode) {
      await apiRequest(`/consultations/conferences/${encodeURIComponent(callObj.roomCode)}/leave`, {
        method: 'POST',
        body: {}
      }).catch(() => {});
    } else if (callObj?.isSupportCall && callObj?.callUid) {
      await apiRequest(`/tenants/me/developer-support/calls/${encodeURIComponent(callObj.callUid)}/end`, {
        method: 'POST',
        body: { status }
      }).catch(() => {});
    } else if (callObj?.callUid) {
      await apiRequest(`/consultations/calls/${encodeURIComponent(callObj.callUid)}/end`, {
        method: 'POST',
        body: { status }
      }).catch(() => {});
    }
    setIncomingCall(null);
    setOutgoingCall(null);
    setActiveCall(null);
  };

  if (!incomingCall && !outgoingCall && !activeCall) return null;

  return (
    <div className="px-4 py-2.5 bg-[#3A040A] border-b-2 border-[#D49A2A] text-white text-xs flex flex-wrap items-center justify-between gap-3">
      {incomingCall && (
        <>
          <div className="flex items-center gap-2.5">
            <Volume2 className="w-4 h-4 text-[#F3CB6E] animate-pulse" />
            <span>
              <strong>Incoming {incomingCall.callMode === 'VOICE' ? 'Voice' : 'Video'} Call:</strong>{' '}
              You have an incoming call from <strong>{incomingCall.callerName}</strong> ({incomingCall.callerRole})
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleAnswer}
              className="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold inline-flex items-center gap-1"
            >
              <PhoneCall className="w-3.5 h-3.5" /> Answer Fast
            </button>
            <button
              type="button"
              onClick={() => handleDeclineOrEnd(incomingCall, 'DECLINED')}
              className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1"
            >
              <PhoneOff className="w-3.5 h-3.5" /> Decline
            </button>
          </div>
        </>
      )}

      {!incomingCall && outgoingCall && (
        <>
          <div className="flex items-center gap-2.5">
            <PhoneCall className="w-4 h-4 text-[#F3CB6E] animate-pulse" />
            <span>
              Calling <strong>{outgoingCall.calleeName || 'Organization Team'}</strong> ({outgoingCall.callMode}) — Ringing...
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleDeclineOrEnd(outgoingCall, 'ENDED')}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1"
          >
            <PhoneOff className="w-3.5 h-3.5" /> Cancel Ring
          </button>
        </>
      )}

      {!incomingCall && !outgoingCall && activeCall && (
        <>
          <div className="flex items-center gap-3 flex-wrap">
            <span className="inline-flex items-center gap-1.5 font-bold text-emerald-300">
              <Video className="w-4 h-4" /> Call Connected ({activeCall.roomCode})
            </span>
            <span className="inline-flex items-center gap-1 text-[#FCE8B2]">
              <Users className="w-3.5 h-3.5" /> On Call ({activeCall.participants?.length || 0}):{' '}
              {(activeCall.participants || []).map((p) => p.fullName).join(', ')}
            </span>
          </div>
          <button
            type="button"
            onClick={() => handleDeclineOrEnd(activeCall, 'ENDED')}
            className="px-3 py-1 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold inline-flex items-center gap-1"
          >
            <PhoneOff className="w-3.5 h-3.5" /> End Call
          </button>
        </>
      )}
    </div>
  );
}
