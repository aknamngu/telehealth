import { socket } from './socket';
import { attachMedia, PendingIce, rtcConfiguration, setActivePeer } from './webrtc';
import { useEffect, useRef, useState, useCallback, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getAuthToken, getAuthUser } from './auth';
import PrivacyPolicyModal, { POLICY_VERSION } from './PrivacyPolicyModal';
import { useLanguage } from './i18n';
import VitalSignsPanel from './VitalSignsPanel';
import {
  Activity,
  ArrowLeft,
  CalendarDays,
  Clock,
  Image,
  MicOff,
  PhoneOff,
  Send,
  ShieldCheck,
  Stethoscope,
  Video,
  VideoOff,
} from 'lucide-react';

interface Doctor {
  id: number;
  name: string;
  specialty: string;
}

interface Message {
  id?: number;
  senderId?: number;
  sender: 'patient' | 'doctor';
  text: string;
  time: string;
  type?: 'TEXT' | 'IMAGE' | 'FILE';
}

interface ApiDoctorProfile {
  specialty?: string;
  experienceYears?: number;
  bio?: string | null;
}

interface ApiDoctorUser {
  id: number;
  email: string;
  fullName: string;
  role: string;
  doctorProfile?: ApiDoctorProfile | null;
}

interface ApiWrapper<T> {
  message?: string;
  data: T;
}

type CallStatus = 'idle' | 'calling' | 'connected' | 'declined' | 'ended' | 'busy';

import { API_URL } from "./config";

// TIME_SLOTS removed

function Clinic() {
  const navigate = useNavigate();
  const { language, t } = useLanguage();
  const [searchParams] = useSearchParams();
  const authUser = getAuthUser();
  const queryDocId = searchParams.get('doc');
  const queryAppointmentId = searchParams.get('appointmentId');
  const docId = queryDocId ?? '1';
  const appointmentId = queryAppointmentId ?? queryDocId ?? '1';
  const autoAccept = searchParams.get('autoAccept') === 'true';
  const callAttempt = searchParams.get('callAttempt');
  const isEmergencyParam = searchParams.get('isEmergency') === 'true';

  const [doctorsList, setDoctorsList] = useState<Doctor[]>([]);
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [selectedDoctorId, setSelectedDoctorId] = useState<number>(Number(docId));
  const [chatInput, setChatInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [busyMessage, setBusyMessage] = useState<string>('');
  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOff, setIsVideoOff] = useState(false);
  const [cameraReady, setCameraReady] = useState(false);
  const [roomReady, setRoomReady] = useState(false);
  const [isEmergencyCall, setIsEmergencyCall] = useState(isEmergencyParam);
  const [consultationConsent, setConsultationConsent] = useState(false);
  const [consentChecked, setConsentChecked] = useState(false);
  const [consentLoading, setConsentLoading] = useState(true);
  const [consentSaving, setConsentSaving] = useState(false);
  const [consentError, setConsentError] = useState('');
  const [policyVisible, setPolicyVisible] = useState(false);
  const [policyOpened, setPolicyOpened] = useState(false);

  // Modals state
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showPrescriptionModal, setShowPrescriptionModal] = useState(false);
  
  // Prescription Form State
  const [diagnosis, setDiagnosis] = useState('');
  const [medicines, setMedicines] = useState('');
  const [prescriptionLoading, setPrescriptionLoading] = useState(false);
  const [prescriptionMessage, setPrescriptionMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Schedule Form State
  const [scheduleDate, setScheduleDate] = useState<string>(new Date().toISOString().split('T')[0]);
  const [selectedSlot, setSelectedSlot] = useState<{startTime: string, endTime: string} | null>(null);
  const [availableSlots, setAvailableSlots] = useState<{startTime: string, endTime: string}[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [bookingLoading, setBookingLoading] = useState(false);
  const [bookingMessage, setBookingMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Lịch sử bệnh án (cho Bác sĩ)
  const [medicalHistory, setMedicalHistory] = useState<any[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Trạng thái Ghi hình (Record Video)
  const [isRecording, setIsRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);


  const chatEndRef = useRef<HTMLDivElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef(new PendingIce());
  const bindLocalVideo = useCallback((node: HTMLVideoElement | null) => {
    localVideoRef.current = node;
    attachMedia(node, localStreamRef.current);
  }, []);
  const bindRemoteVideo = useCallback((node: HTMLVideoElement | null) => {
    remoteVideoRef.current = node;
    attachMedia(node, remoteStreamRef.current);
  }, []);

  useEffect(() => {
    const token = getAuthToken();
    if (!token || !appointmentId) return;
    setConsentLoading(true);
    fetch(`${API_URL}/consents/appointments/${appointmentId}/me`, { headers: { Authorization: `Bearer ${token}` } })
      .then(async (response) => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.message || 'Không thể kiểm tra đồng ý chính sách.');
        setConsultationConsent(Boolean(payload.data?.accepted));
      })
      .catch((error) => setConsentError(error instanceof Error ? error.message : 'Không thể kiểm tra đồng ý chính sách.'))
      .finally(() => setConsentLoading(false));
  }, [appointmentId]);

  async function acceptConsultationConsent() {
    if (!policyOpened || !consentChecked) return;
    setConsentSaving(true); setConsentError('');
    try {
      const response = await fetch(`${API_URL}/consents/appointments/${appointmentId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${getAuthToken()}` },
        body: JSON.stringify({ consentAccepted: true, policyVersion: POLICY_VERSION }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.message || 'Không thể ghi nhận đồng ý.');
      setConsultationConsent(true);
    } catch (error) {
      setConsentError(error instanceof Error ? error.message : 'Không thể ghi nhận đồng ý.');
    } finally { setConsentSaving(false); }
  }

  // ─── 1. Khởi động Camera ───────────────────────────────────────────────────
  useEffect(() => {
    if (!consultationConsent) return;
    let disposed = false;
    async function startCamera() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('HTTPS hoặc localhost là bắt buộc để dùng camera.');
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (disposed) { stream.getTracks().forEach(track => track.stop()); return; }
        localStreamRef.current = stream;
        attachMedia(localVideoRef.current, stream);
        setCameraReady(true);
        console.log('📷 Camera ready');
      } catch (err) {
        if (!disposed) {
          console.error('Lỗi webcam:', err);
          setBusyMessage('Không mở được camera/micro. Kiểm tra HTTPS và quyền truy cập.');
          setCallStatus('busy');
        }
      }
    }
    startCamera();
    return () => {
      disposed = true;
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    };
  }, [consultationConsent]);

  // ─── 2. Tải danh sách Bác sĩ từ API backend ──────────────────────────────
  useEffect(() => {
    fetch(`${API_URL}/doctors`)
      .then((r) => r.json())
      .then((payload: ApiWrapper<ApiDoctorUser[]> | ApiDoctorUser[]) => {
        const records = Array.isArray(payload) ? payload : payload.data;
        if (Array.isArray(records) && records.length > 0) {
          const docs: Doctor[] = records.map((d) => ({
            id: d.id,
            name: d.fullName,
            specialty: d.doctorProfile?.specialty ?? 'Đa khoa',
          }));

          setDoctorsList(docs);

          // Chọn bác sĩ khớp với docId hoặc lấy bác sĩ đầu tiên trong DB
          const currentDoc = docs.find((d) => d.id === Number(docId)) ?? docs[0];
          setDoctor(currentDoc);
          setSelectedDoctorId(currentDoc.id);
        } else {
          // Fallback nếu chưa có bác sĩ
          const fallback = { id: 1, name: 'BS. Trực tuyến', specialty: 'Đa khoa' };
          setDoctorsList([fallback]);
          setDoctor(fallback);
          setSelectedDoctorId(1);
        }
      })
      .catch(() => {
        const fallback = { id: 1, name: 'BS. Trực tuyến', specialty: 'Đa khoa' };
        setDoctorsList([fallback]);
        setDoctor(fallback);
        setSelectedDoctorId(1);
      });
  }, [docId]);

  // ─── 4. Scroll chat ───────────────────────────────────────────────────────
  useEffect(() => { chatEndRef.current?.scrollIntoView({ behavior: 'smooth' }); }, [messages]);

  // Load chat history
  useEffect(() => {
    if (!appointmentId) return;
    const token = getAuthToken();
    if (!token) return;
    fetch(`${API_URL}/messages/appointment/${appointmentId}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
      .then(res => res.json())
      .then(data => {
        if (data.data && Array.isArray(data.data)) {
          const loaded = data.data.map((m: any) => ({
            id: m.id,
            sender: m.sender?.role === 'DOCTOR' ? 'doctor' : 'patient',
            senderId: m.sender?.id || m.senderId,
            text: m.content,
            type: m.messageType,
            time: new Date(m.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
          }));
          setMessages(loaded);
        }
      })
      .catch(err => console.error("Error loading messages:", err));
  }, [appointmentId]);

  const resetPeer = useCallback(() => {
    pcRef.current?.close();
    pendingIceRef.current.clear();
    remoteStreamRef.current = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    const pc = new RTCPeerConnection(rtcConfiguration());
    pcRef.current = pc;
    setActivePeer(pc);
    pc.onicecandidate = event => {
      if (event.candidate && pcRef.current === pc && socket.connected) {
        socket.emit('candidate', { candidate: event.candidate.toJSON(), appointmentId });
      }
    };
    pc.ontrack = event => {
      if (pcRef.current !== pc) return;
      if (event.streams[0]) remoteStreamRef.current = event.streams[0];
      else {
        remoteStreamRef.current ??= new MediaStream();
        if (!remoteStreamRef.current.getTracks().some(track => track.id === event.track.id)) {
          remoteStreamRef.current.addTrack(event.track);
        }
      }
      attachMedia(remoteVideoRef.current, remoteStreamRef.current);
    };
    pc.onconnectionstatechange = () => {
      if (pcRef.current !== pc) return;
      if (pc.connectionState === 'connected') setCallStatus('connected');
      if (pc.connectionState === 'failed') {
        setBusyMessage('Không kết nối được luồng video. Kiểm tra mạng hoặc cấu hình TURN, rồi thử lại.');
        setCallStatus('busy');
      }
      // A transient disconnected state is not a completed consultation.
    };
    return pc;
  }, [appointmentId]);

  useEffect(() => {
    if (!consultationConsent) return;
    resetPeer();
    return () => {
      const pc = pcRef.current;
      pcRef.current = null;
      pc?.close();
      pendingIceRef.current.clear();
      setActivePeer(null);
      remoteStreamRef.current = null;
    };
  }, [consultationConsent, resetPeer]);

  // ─── 5.1 Xử lý dọn dẹp khi thoát trang (tránh kẹt trạng thái bận) ─────────
  const callStatusRef = useRef(callStatus);
  useEffect(() => {
    callStatusRef.current = callStatus;
  }, [callStatus]);

  useEffect(() => {
    if (!appointmentId) return;
    const handleUnload = () => {
      if (callStatusRef.current === 'calling' || callStatusRef.current === 'connected') {
        socket.emit('call:end', { appointmentId });
      }
    };
    window.addEventListener('beforeunload', handleUnload);
    return () => {
      window.removeEventListener('beforeunload', handleUnload);
      handleUnload();
    };
  }, [appointmentId]);

  // ─── 6. Setup Socket Listeners (Xử lý Gọi thường, Báo bận, Cấp cứu) ──────
  useEffect(() => {
    if (!cameraReady || !consultationConsent || !appointmentId) return;

    let autoActionSent = false;
    let disposed = false;

    const addLocalTracks = () => {
      const pc = pcRef.current;
      if (!pc || !localStreamRef.current) return;
      localStreamRef.current.getTracks().forEach((track) => {
        if (pc.getSenders().some(sender => sender.track?.kind === track.kind)) return;
        pc.addTrack(track, localStreamRef.current!);
        console.log('🎙️ Added local track:', track.kind);
      });
    };

    const handleCallAccept = async () => {
      if (authUser?.role !== 'PATIENT') return;
      console.log('✅ Patient received call:accept, creating offer...');
      try {
        addLocalTracks();
        const pc = pcRef.current!;
        const offer = await pc.createOffer({ offerToReceiveVideo: true, offerToReceiveAudio: true });
        await pc.setLocalDescription(offer);
        socket.emit('offer', { offer, appointmentId });
        setCallStatus('calling');
      } catch (err) {
        console.error('Lỗi tạo offer:', err);
      }
    };

    const handleOffer = async (offer: RTCSessionDescriptionInit) => {
      if (authUser?.role !== 'DOCTOR') return;
      console.log('📥 Doctor received offer, creating answer...');
      try {
        addLocalTracks();
        const pc = pcRef.current!;
        await pc.setRemoteDescription(offer);
        await pendingIceRef.current.flush(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        socket.emit('answer', { answer, appointmentId });
      } catch (err) {
        console.error('Lỗi tạo answer:', err);
      }
    };

    const handleAnswer = async (answer: RTCSessionDescriptionInit) => {
      if (authUser?.role !== 'PATIENT') return;
      console.log('📥 Patient received answer');
      try {
        const pc = pcRef.current;
        if (!pc) return;
        await pc.setRemoteDescription(answer);
        await pendingIceRef.current.flush(pc);
      } catch (err) {
        console.error('Lỗi set answer:', err);
      }
    };

    const handleCandidate = async (candidate: RTCIceCandidateInit) => {
      try {
        if (pcRef.current && candidate) {
          await pendingIceRef.current.add(pcRef.current, candidate);
        }
      } catch (err) {
        console.error('Lỗi add candidate:', err);
      }
    };

    const handleCallBusy = (payload: { message: string }) => {
      console.log('⚠️ Received call:busy event:', payload);
      setCallStatus('busy');
      setBusyMessage(payload.message || 'Bác sĩ hiện đang trong phiên tư vấn khác. Vui lòng đặt lịch hoặc chờ bác sĩ hoàn thành!');
    };

    const handleCallDecline = () => setCallStatus('declined');

    const handleCallEnd = (data?: { reason?: string; message?: string }) => {
      console.log('📴 Call ended', data);
      setCallStatus('ended');
      pcRef.current?.close();
      if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
      remoteStreamRef.current = null;
      pendingIceRef.current.clear();
      if (data?.message) {
        alert(data.message);
      }
      if (authUser?.role === 'DOCTOR') {
        setShowPrescriptionModal(true);
      }
    };

    const handleNewMessage = (msg: any) => {
      setMessages((prev) => {
        if (prev.some(m => m.id === msg.id)) return prev; // Avoid duplicates
        
        // Cố gắng parse sender từ server
        const senderRole = msg.sender?.role || msg.senderRole;
        const mappedSender = senderRole === 'DOCTOR' ? 'doctor' : 'patient';
        
        return [...prev, {
          id: msg.id,
          sender: mappedSender,
          senderId: msg.senderId || msg.sender?.id,
          text: msg.content,
          type: msg.messageType,
          time: new Date(msg.createdAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' })
        }];
      });
    };

    socket.on('call:accept', handleCallAccept);
    socket.on('offer', handleOffer);
    socket.on('answer', handleAnswer);
    socket.on('candidate', handleCandidate);
    socket.on('call:busy', handleCallBusy);
    socket.on('call:decline', handleCallDecline);
    socket.on('call:end', handleCallEnd);
    socket.on('newMessage', handleNewMessage);

    const disconnected = () => setRoomReady(false);
    const join = () => {
      setRoomReady(false);
      socket.timeout(8000).emit('joinRoom', appointmentId, (error: Error | null, result?: { ok?: boolean }) => {
        if (disposed) return;
        if (error || !result?.ok) {
          setBusyMessage('Không thể tham gia phòng khám. Kiểm tra kết nối và xác nhận chính sách.');
          setCallStatus('busy');
          return;
        }
        setRoomReady(true);
        if (autoActionSent) return;
        autoActionSent = true;
        if (authUser?.role === 'DOCTOR' && autoAccept) {
          setShowPrescriptionModal(false);
          if (!pcRef.current || ['closed', 'failed'].includes(pcRef.current.connectionState)) resetPeer();
          addLocalTracks();
          socket.emit('call:accept', { appointmentId });
          setCallStatus('calling');
        } else if (authUser?.role === 'PATIENT' && isEmergencyParam) {
          setCallStatus('calling');
          setIsEmergencyCall(true);
          socket.emit('call:emergency', { appointmentId, emergencyType: 'Cấp cứu nguy kịch' });
        }
      });
    };
    socket.on('connect', join);
    socket.on('disconnect', disconnected);
    if (socket.connected) join();

    return () => {
      disposed = true;
      socket.off('connect', join);
      socket.off('disconnect', disconnected);
      setRoomReady(false);
      if (socket.connected) socket.emit('leaveRoom', appointmentId);
      socket.off('call:accept', handleCallAccept);
      socket.off('offer', handleOffer);
      socket.off('answer', handleAnswer);
      socket.off('candidate', handleCandidate);
      socket.off('call:busy', handleCallBusy);
      socket.off('call:decline', handleCallDecline);
      socket.off('call:end', handleCallEnd);
      socket.off('newMessage', handleNewMessage);
    };
  }, [cameraReady, consultationConsent, appointmentId, authUser?.id, authUser?.fullName, authUser?.role, autoAccept, callAttempt, isEmergencyParam, resetPeer]);

  // ─── Actions ──────────────────────────────────────────────────────────────
  const startCall = useCallback(() => {
    if (callStatus !== 'idle') return;
    if (!socket.connected || !cameraReady || !roomReady) { setBusyMessage('Chưa kết nối máy chủ hoặc camera. Vui lòng thử lại.'); setCallStatus('busy'); return; }
    if (!pcRef.current || pcRef.current.connectionState === 'closed' || pcRef.current.connectionState === 'failed') resetPeer();
    const targetDoctorId = selectedDoctorId || doctor?.id || Number(docId);
    setCallStatus('calling');
    setBusyMessage('');
    setIsEmergencyCall(false);

    socket.emit('call:invite', {
      appointmentId,
      doctorId: targetDoctorId,
      fromName: authUser?.fullName ?? 'Bệnh nhân',
      fromRole: authUser?.role ?? 'PATIENT',
    });
    console.log('📞 call:invite emitted', { appointmentId, doctorId: targetDoctorId });
  }, [callStatus, cameraReady, roomReady, resetPeer, selectedDoctorId, doctor?.id, docId, appointmentId, authUser?.fullName, authUser?.role]);

  // Tải danh sách giờ rảnh của bác sĩ cho Modal Đặt Lịch
  useEffect(() => {
    if (selectedDoctorId && scheduleDate) {
      setLoadingSlots(true);
      const token = getAuthToken();
      fetch(`${API_URL}/doctors/${selectedDoctorId}/schedules?date=${scheduleDate}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : undefined
      })
        .then(res => res.json())
        .then(data => {
          if (data.data) {
            const unbooked = data.data.filter((s: any) => !s.isBooked);
            setAvailableSlots(unbooked);
            setSelectedSlot(null); // Reset selection
          } else {
            setAvailableSlots([]);
          }
        })
        .catch(() => setAvailableSlots([]))
        .finally(() => setLoadingSlots(false));
    }
  }, [selectedDoctorId, scheduleDate]);

  // Đặt lịch khám theo slot
  const handleScheduleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!authUser) {
      setBookingMessage({ type: 'error', text: 'Vui lòng đăng nhập để đặt lịch!' });
      return;
    }
    if (!selectedSlot) {
      setBookingMessage({ type: 'error', text: 'Vui lòng chọn khung giờ khám!' });
      return;
    }

    const token = getAuthToken();
    if (!token) {
      navigate('/login');
      return;
    }

    setBookingLoading(true);
    setBookingMessage(null);

    const slot = selectedSlot;
    const targetDoctorId = selectedDoctorId || doctor?.id || Number(docId);

    try {
      const response = await fetch(`${API_URL}/appointments`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          doctorId: targetDoctorId,
          appointmentDate: scheduleDate,
          startTime: slot.startTime,
          endTime: slot.endTime,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message ?? 'Đã có lỗi xảy ra khi đặt lịch!');
      }

      setBookingMessage({
        type: 'success',
        text: `Đặt lịch khám với ${doctor?.name ?? 'Bác sĩ'} (${slot.startTime} - ${slot.endTime} ngày ${scheduleDate}) thành công!`,
      });
      setTimeout(() => {
        setShowScheduleModal(false);
        setBookingMessage(null);
      }, 2500);
    } catch (err) {
      setBookingMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Không thể đặt lịch trùng!',
      });
    } finally {
      setBookingLoading(false);
    }
  };

  const handlePrescriptionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const token = getAuthToken();
    if (!token) {
      navigate('/login');
      return;
    }

    if (!diagnosis.trim() || !medicines.trim()) {
      setPrescriptionMessage({ type: 'error', text: 'Vui lòng điền đầy đủ Chẩn đoán và Đơn thuốc!' });
      return;
    }

    setPrescriptionLoading(true);
    setPrescriptionMessage(null);

    try {
      const response = await fetch(`${API_URL}/appointments/${appointmentId}/complete`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          diagnosis,
          medicines,
        }),
      });

      const data = await response.json();

      if (!response.ok) {
        throw new Error(data.message ?? 'Đã có lỗi xảy ra khi kê đơn!');
      }

      setPrescriptionMessage({
        type: 'success',
        text: 'Đã hoàn tất ca khám và gửi đơn thuốc cho bệnh nhân thành công!',
      });
      setTimeout(() => {
        setShowPrescriptionModal(false);
        navigate('/'); // Điều hướng về trang chủ sau khi hoàn thành
      }, 2500);
    } catch (err) {
      setPrescriptionMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Lỗi không xác định!',
      });
    } finally {
      setPrescriptionLoading(false);
    }
  };

  const endCall = useCallback(() => {
    socket.emit('call:end', { appointmentId });
    pcRef.current?.close();
    setCallStatus('ended');
    setIsEmergencyCall(false);
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    remoteStreamRef.current = null;
    pendingIceRef.current.clear();
    
    if (authUser?.role === 'DOCTOR') {
      setShowPrescriptionModal(true);
    }
  }, [appointmentId, authUser?.role]);

  const toggleMic = () => {
    if (localStreamRef.current) {
      const track = localStreamRef.current.getAudioTracks()[0];
      track.enabled = !track.enabled;
      setIsMuted(!track.enabled);
    }
  };

  const loadPatientHistory = async () => {
    if (authUser?.role !== 'DOCTOR' || !appointmentId) return;
    const token = getAuthToken();
    if (!token) return;

    setLoadingHistory(true);
    try {
      // 1. Lấy thông tin cuộc hẹn để biết patientId
      const res = await fetch(`${API_URL}/appointments`, { headers: { Authorization: `Bearer ${token}` } });
      const data = await res.json();
      const appt = data.data?.find((a: any) => a.id === Number(appointmentId));
      if (!appt?.patientId) throw new Error("Không tìm thấy bệnh nhân");

      // 2. Gọi API lấy lịch sử AI
      const histRes = await fetch(`${API_URL}/appointments/patient/${appt.patientId}/history`, { headers: { Authorization: `Bearer ${token}` } });
      const histData = await histRes.json();
      setMedicalHistory(histData.data || []);
      setShowHistory(true);
    } catch(e) {
      console.error(e);
    } finally {
      setLoadingHistory(false);
    }
  };

  const startRecording = () => {
    // 1. Gộp stream local và remote
    const remoteStream = remoteStreamRef.current;
    if (!localStreamRef.current && !remoteStream) return alert('Chưa có luồng video để ghi hình');

    const tracks: MediaStreamTrack[] = [];
    if (localStreamRef.current) tracks.push(...localStreamRef.current.getTracks());
    if (remoteStream) tracks.push(...(remoteStream as MediaStream).getTracks());
    
    if (tracks.length === 0) return;
    const combinedStream = new MediaStream(tracks);

    // 2. Khởi tạo MediaRecorder
    recordedChunksRef.current = [];
    try {
      const mr = new MediaRecorder(combinedStream, { mimeType: 'video/webm; codecs=vp9' });
      mediaRecorderRef.current = mr;

      mr.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunksRef.current.push(e.data);
      };

      mr.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: 'video/webm' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.style.display = 'none';
        a.href = url;
        a.download = `telehealth_record_${new Date().getTime()}.webm`;
        document.body.appendChild(a);
        a.click();
        setTimeout(() => {
          document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
        }, 100);
      };

      mr.start();
      setIsRecording(true);
    } catch (e) {
      console.error('Lỗi khởi tạo MediaRecorder:', e);
      alert('Trình duyệt không hỗ trợ ghi hình hoặc cấu hình lỗi.');
    }
  };

  const stopRecording = () => {
    if (mediaRecorderRef.current && isRecording) {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  // ----- RENDERING -----
  const toggleVideo = () => {
    const track = localStreamRef.current?.getVideoTracks()[0];
    if (track) { track.enabled = !track.enabled; setIsVideoOff(!track.enabled); }
  };

  const handleSend = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    
    if (authUser && appointmentId) {
      socket.emit('sendMessage', {
        appointmentId: Number(appointmentId),
        senderId: authUser.id,
        senderRole: authUser.role,
        messageType: 'TEXT',
        content: chatInput.trim()
      });
    } else {
      // Fallback local
      setMessages((p) => [
        ...p,
        { sender: authUser?.role === 'DOCTOR' ? 'doctor' : 'patient', text: chatInput.trim(), time: new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }) },
      ]);
    }
    setChatInput('');
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    
    if (file.size > 2 * 1024 * 1024) {
      alert("File ảnh quá lớn, vui lòng chọn file < 2MB");
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const base64 = ev.target?.result as string;
      if (authUser && appointmentId) {
        socket.emit('sendMessage', {
          appointmentId: Number(appointmentId),
          senderId: authUser.id,
          senderRole: authUser.role,
          messageType: 'IMAGE',
          content: base64
        });
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const isConnected = callStatus === 'connected';
  const isCalling = callStatus === 'calling';
  const isBusy = callStatus === 'busy';

  return (
    <div className="min-h-screen text-slate-900">
      <div className="pointer-events-none fixed inset-0 -z-10 bg-[radial-gradient(circle_at_top_left,_rgba(14,165,233,0.16),_transparent_30%),radial-gradient(circle_at_top_right,_rgba(16,185,129,0.12),_transparent_28%),linear-gradient(180deg,_#f8fafc_0%,_#edf5ff_50%,_#f8fafc_100%)]" />

      {!consultationConsent && (
        <div className="fixed inset-0 z-[9998] grid place-items-center bg-slate-950/80 p-4 backdrop-blur-md">
          <section className="w-full max-w-xl rounded-[2rem] bg-white p-7 shadow-2xl">
            <div className="flex items-start gap-3"><ShieldCheck className="mt-1 h-7 w-7 text-emerald-600" /><div><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-700">FR30 · #{appointmentId}</p><h1 className="mt-1 text-2xl font-black">{t('consultationConsentTitle')}</h1></div></div>
            <p className="mt-5 text-sm leading-7 text-slate-600">{t('consultationConsentText')}</p>
            {consentLoading ? <p className="mt-5 text-sm font-semibold text-sky-700">{language === 'vi' ? 'Đang kiểm tra trạng thái đồng ý...' : 'Checking consent status...'}</p> : <>
              <button type="button" onClick={() => { setPolicyOpened(true); setPolicyVisible(true); }} className="mt-5 text-sm font-bold text-sky-700 underline">{t('readPolicy')}</button>
              <label className="mt-4 flex items-start gap-3 rounded-2xl bg-slate-50 p-4 text-sm"><input type="checkbox" disabled={!policyOpened} checked={consentChecked} onChange={(event) => setConsentChecked(event.target.checked)} className="mt-1" /><span>{t('acceptConsultation')}</span></label>
              {consentError && <p className="mt-4 rounded-2xl bg-rose-50 p-3 text-sm font-semibold text-rose-700">{consentError}</p>}
              <div className="mt-6 flex gap-3"><button type="button" onClick={() => navigate('/dashboard')} className="flex-1 rounded-2xl border border-slate-200 px-4 py-3 text-sm font-bold">{language === 'vi' ? 'Quay lại' : 'Go back'}</button><button type="button" onClick={acceptConsultationConsent} disabled={!consentChecked || consentSaving} className="flex-[2] rounded-2xl bg-slate-950 px-4 py-3 text-sm font-bold text-white disabled:opacity-40">{consentSaving ? t('saving') : t('continueClinic')}</button></div>
            </>}
          </section>
          <PrivacyPolicyModal open={policyVisible} onClose={() => setPolicyVisible(false)} />
        </div>
      )}

      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-white/60 bg-white/80 backdrop-blur-xl shadow-[0_8px_32px_rgba(15,23,42,0.04)]">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate('/')}
              className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 transition hover:border-sky-200 hover:text-sky-700"
            >
              <ArrowLeft className="h-4 w-4" />
              Về trang chủ
            </button>
            <div className="hidden items-center gap-3 sm:flex">
              <div className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-sky-600 via-cyan-500 to-emerald-500 text-xs font-black tracking-[0.2em] text-white shadow-lg shadow-sky-500/20">
                OS
              </div>
              <div>
                <p className="text-sm font-extrabold text-slate-950">Phòng khám trực tuyến</p>
                <p className="text-[11px] font-medium uppercase tracking-[0.2em] text-slate-500">Workspace tư vấn live</p>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Action Header Buttons */}
            {authUser?.role !== 'DOCTOR' && (
              <>
                <button
                  onClick={() => setShowScheduleModal(true)}
                  className="inline-flex items-center gap-2 rounded-full border border-sky-200 bg-sky-50 px-3.5 py-2 text-xs font-bold text-sky-700 hover:bg-sky-100 transition"
                >
                  <Clock className="h-4 w-4" />
                  Đặt lịch hẹn
                </button>
              </>
            )}

            {isConnected && (
              <div className="flex items-center gap-2 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-semibold text-emerald-700">
                <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
                {isEmergencyCall ? 'Cấp cứu SOS đang kết nối' : 'Đang kết nối'}
              </div>
            )}

            <div className="rounded-full border border-sky-100 bg-sky-50 px-3 py-2 text-sm font-bold text-sky-700">
              Mã cuộc hẹn #{appointmentId}
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto grid max-w-7xl gap-6 px-4 py-6 lg:grid-cols-[1.6fr_0.95fr] lg:px-8">
        <section className="space-y-6">
          {/* Video Room Card */}
          <div className="overflow-hidden rounded-[2rem] border border-slate-100 bg-white shadow-[0_24px_80px_rgba(15,23,42,0.08)]">
            {/* Card Header */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-4">
              <div className="flex items-center gap-3">
                <div className={`grid h-11 w-11 place-items-center rounded-2xl text-white shadow-lg ${isEmergencyCall ? 'bg-rose-600' : 'bg-slate-950'}`}>
                  <Video className="h-5 w-5" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <p className="text-xs font-bold uppercase tracking-[0.24em] text-slate-500">Phòng video</p>
                    {isEmergencyCall && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-black uppercase text-rose-700">
                        🚨 Ca Cấp Cứu SOS
                      </span>
                    )}
                  </div>
                  <h1 className="text-lg font-black tracking-tight text-slate-950">{doctor?.name ?? 'Đang tải...'}</h1>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-2 rounded-full border border-sky-100 bg-sky-50 px-3 py-2 text-sm font-semibold text-sky-700">
                  <ShieldCheck className="h-4 w-4" />
                  Kết nối bảo mật
                </div>

                {/* Nút Gọi thường */}
                {callStatus === 'idle' && authUser?.role !== 'DOCTOR' && (
                  <button
                    onClick={startCall}
                    disabled={!cameraReady || !roomReady}
                    data-testid="start-call"
                    className="flex items-center gap-2 rounded-full bg-sky-600 px-4 py-2 text-sm font-bold text-white shadow-lg transition hover:bg-sky-700 active:scale-95"
                  >
                    <Video className="h-4 w-4" />
                    Bắt đầu gọi
                  </button>
                )}

                {/* Nút Kết thúc khi đang gọi hoặc đã kết nối */}
                {(isCalling || isConnected) && (
                  <button
                    onClick={endCall}
                    className="flex items-center gap-2 rounded-full bg-rose-600 px-4 py-2 text-sm font-bold text-white shadow-lg transition hover:bg-rose-700 active:scale-95"
                  >
                    <PhoneOff className="h-4 w-4" />
                    Kết thúc
                  </button>
                )}
              </div>
            </div>

            {/* ═══ VIDEO AREA ═══ */}
            <div className="relative">
              {/* CONNECTED: Remote video + Local PiP */}
              {isConnected ? (
                <div className="relative h-[420px] w-full overflow-hidden bg-slate-900">
                  <video
                    data-testid="remote-video"
                    ref={bindRemoteVideo}
                    onClick={event => void event.currentTarget.play().catch(() => {})}
                    autoPlay
                    playsInline
                    className="h-full w-full object-cover"
                  />
                  <div className="absolute left-4 top-4 z-10 flex items-center gap-2 rounded-full border border-white/20 bg-black/50 px-3 py-1 text-xs font-semibold text-white backdrop-blur">
                    {isEmergencyCall && <span className="h-2 w-2 rounded-full bg-rose-500 animate-ping" />}
                    {authUser?.role === 'PATIENT' ? (doctor?.name ?? 'Bác sĩ') : 'Bệnh nhân'}
                  </div>

                  {/* Local PiP */}
                  <div className="absolute bottom-4 right-4 z-10 h-32 w-48 overflow-hidden rounded-2xl border-2 border-white/30 bg-black shadow-xl">
                    <video data-testid="local-video" data-room-ready={roomReady} ref={bindLocalVideo} autoPlay muted playsInline className="h-full w-full object-cover" />
                    <div className="absolute left-2 top-2 rounded bg-black/60 px-1.5 py-0.5 text-[10px] font-bold text-white">BẠN</div>
                  </div>

                  {/* Controls overlay */}
                  <div className="absolute bottom-4 left-1/2 z-10 flex -translate-x-1/2 gap-3">
                    <button
                      onClick={toggleMic}
                      className={`grid h-11 w-11 place-items-center rounded-full border shadow-lg backdrop-blur transition active:scale-90 ${isMuted ? 'border-rose-400 bg-rose-500/80 text-white' : 'border-white/20 bg-white/20 text-white hover:bg-white/30'}`}
                      title={isMuted ? 'Bật mic' : 'Tắt mic'}
                    >
                      <MicOff className="h-4 w-4" />
                    </button>
                    <button
                      onClick={endCall}
                      className="grid h-12 w-12 place-items-center rounded-full bg-rose-600 text-white shadow-lg shadow-rose-600/40 transition hover:bg-rose-700 active:scale-90"
                    >
                      <PhoneOff className="h-5 w-5" />
                    </button>
                    <button
                      onClick={toggleVideo}
                      className={`grid h-11 w-11 place-items-center rounded-full border shadow-lg backdrop-blur transition active:scale-90 ${isVideoOff ? 'border-rose-400 bg-rose-500/80 text-white' : 'border-white/20 bg-white/20 text-white hover:bg-white/30'}`}
                      title={isVideoOff ? 'Bật camera' : 'Tắt camera'}
                    >
                      <VideoOff className="h-4 w-4" />
                    </button>
                    {authUser?.role === 'DOCTOR' && (
                      <button
                        onClick={isRecording ? stopRecording : startRecording}
                        className={`grid h-11 w-11 place-items-center rounded-full border shadow-lg backdrop-blur transition active:scale-90 ${isRecording ? 'border-rose-400 bg-rose-500 text-white animate-pulse' : 'border-white/20 bg-white/20 text-white hover:bg-white/30'}`}
                        title={isRecording ? 'Dừng ghi hình' : 'Ghi hình phiên khám'}
                      >
                        <div className={`h-3 w-3 rounded-full ${isRecording ? 'bg-white' : 'bg-rose-500'}`} />
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                /* IDLE / CALLING / BUSY / ENDED State */
                <div className="relative h-[420px] w-full overflow-hidden bg-[radial-gradient(circle_at_top,_rgba(14,165,233,0.25),_transparent_28%),linear-gradient(180deg,_#020617_0%,_#0f172a_100%)]">
                  <div className="absolute inset-0 flex flex-col items-center justify-center gap-4 px-6 text-center text-white">
                    {callStatus === 'idle' && (
                      <div className="max-w-xl space-y-3">
                        <div className="mx-auto grid h-20 w-20 place-items-center rounded-[1.75rem] border border-white/10 bg-white/10 text-4xl shadow-2xl backdrop-blur">
                          🩺
                        </div>
                        <p className="text-2xl font-black tracking-tight">Sẵn sàng tư vấn</p>
                        <p className="text-sm leading-7 text-slate-300">
                          {authUser?.role === 'DOCTOR'
                            ? 'Bệnh nhân chưa bắt đầu cuộc gọi.'
                            : 'Bấm "Bắt đầu gọi" để yêu cầu bác sĩ tham gia tư vấn.'}
                        </p>
                      </div>
                    )}

                    {/* ĐANG GỌI CẤP CỨU NGUY CẤP */}
                    {isCalling && isEmergencyCall && (
                      <div className="rounded-3xl border border-rose-500/40 bg-rose-500/10 px-8 py-6 shadow-2xl backdrop-blur animate-pulse">
                        <div className="mx-auto mb-3 flex h-16 w-16 items-center justify-center rounded-full bg-rose-600 text-3xl">
                          🆘
                        </div>
                        <p className="text-2xl font-black text-rose-300 uppercase tracking-wide">
                          ĐANG PHÁT BÁO ĐỘNG CẤP CỨU SOS
                        </p>
                        <p className="mt-2 max-w-md text-sm leading-6 text-slate-200">
                          Hệ thống đang ưu tiên gửi thông báo nguy cấp tới toàn bộ bác sĩ trực tuyến. Vui lòng giữ máy!
                        </p>
                      </div>
                    )}

                    {/* ĐANG GỌI THƯỜNG */}
                    {isCalling && !isEmergencyCall && (
                      <div className="rounded-3xl border border-white/10 bg-white/5 px-8 py-6 shadow-lg backdrop-blur">
                        <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center">
                          <span className="relative flex h-12 w-12">
                            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-sky-400 opacity-40" />
                            <span className="relative inline-flex h-12 w-12 items-center justify-center rounded-full bg-sky-500 text-2xl">📞</span>
                          </span>
                        </div>
                        <p className="text-xl font-bold">
                          {authUser?.role === 'DOCTOR' ? 'Đang kết nối với bệnh nhân...' : 'Đang chờ bác sĩ nhận cuộc gọi'}
                        </p>
                        <p className="mt-2 text-sm text-slate-300">Phiên tư vấn sẽ được kết nối ngay khi cả 2 sẵn sàng.</p>
                      </div>
                    )}

                    {/* BÁC SĨ BẬN CUỘC GỌI KHIẾN BỆNH NHÂN KHÔNG GỌI ĐƯỢC */}
                    {isBusy && (
                      <div className="max-w-md rounded-3xl border border-amber-400/40 bg-amber-500/15 p-6 backdrop-blur text-center">
                        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center rounded-full bg-amber-500 text-slate-950 font-black">
                          ⚠️
                        </div>
                        <p className="text-xl font-black text-amber-300">BÁC SĨ ĐANG BẬN TƯ VẤN</p>
                        <p className="mt-2 text-sm leading-6 text-slate-200">
                          {busyMessage || 'Bác sĩ hiện đang trong phiên tư vấn trực tiếp với bệnh nhân khác. Bạn vui lòng Đặt lịch hẹn hoặc chờ ít phút!'}
                        </p>
                        <div className="mt-5 flex justify-center gap-3">
                          <button
                            onClick={() => setShowScheduleModal(true)}
                            className="rounded-full bg-sky-500 px-5 py-2 text-xs font-bold text-white shadow hover:bg-sky-600 transition"
                          >
                            📅 Đặt lịch khám
                          </button>
                          <button
                            onClick={() => setCallStatus('idle')}
                            className="rounded-full bg-white/10 px-4 py-2 text-xs font-semibold text-white hover:bg-white/20 transition"
                          >
                            Đóng
                          </button>
                        </div>
                      </div>
                    )}

                    {callStatus === 'declined' && (
                      <div className="rounded-3xl border border-rose-400/30 bg-rose-500/10 px-8 py-6 backdrop-blur">
                        <p className="text-xl font-bold text-rose-300">Cuộc gọi đã bị từ chối</p>
                        <button onClick={() => setCallStatus('idle')} className="mt-4 rounded-full bg-white/10 px-5 py-2 text-sm font-semibold hover:bg-white/20">
                          Thử lại
                        </button>
                      </div>
                    )}

                    {callStatus === 'ended' && (
                      <div className="rounded-3xl border border-white/10 bg-white/5 px-8 py-6 backdrop-blur">
                        <p className="text-xl font-bold">Cuộc gọi đã kết thúc</p>
                        <button onClick={() => setCallStatus('idle')} className="mt-4 rounded-full bg-sky-500 px-5 py-2 text-sm font-semibold hover:bg-sky-600">
                          Gọi lại
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Local camera preview nhỏ góc phải */}
                  <div className="absolute bottom-5 right-5 h-32 w-48 overflow-hidden rounded-2xl border border-white/20 bg-black/50 shadow-lg">
                    <video data-testid="local-video" data-room-ready={roomReady} ref={bindLocalVideo} autoPlay muted playsInline className="h-full w-full object-cover" />
                    <div className="absolute left-2 top-2 rounded bg-black/50 px-2 py-0.5 text-[10px] font-bold text-white">BẠN</div>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* FR26: Vital signs with explicit provenance */}
          <VitalSignsPanel appointmentId={appointmentId} language={language} />
        </section>

        {/* Sidebar */}
        <aside className="space-y-6">
          {/* Doctor Info & Doctor Selector */}
          <div className="rounded-[2rem] border border-slate-100 bg-white p-6 shadow-[0_20px_60px_rgba(15,23,42,0.06)]">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-sky-700">Bác sĩ tư vấn</p>
                <h2 className="mt-2 text-2xl font-black tracking-tight text-slate-950">{doctor?.name ?? 'Đang tải...'}</h2>
                <p className="mt-1 text-sm text-slate-500">{doctor?.specialty ?? 'Chuyên khoa'}</p>
              </div>
              <div className="grid h-14 w-14 place-items-center rounded-3xl bg-slate-950 text-white">
                <Stethoscope className="h-6 w-6" />
              </div>
            </div>

            {/* Chọn bác sĩ khác */}
            {doctorsList.length > 1 && (
              <div className="mt-4">
                <label className="block text-[11px] font-bold uppercase tracking-[0.18em] text-slate-400 mb-1">
                  Đổi bác sĩ tư vấn:
                </label>
                <select
                  value={selectedDoctorId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setSelectedDoctorId(id);
                    const found = doctorsList.find((d) => d.id === id);
                    if (found) setDoctor(found);
                  }}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 focus:border-sky-500 focus:outline-none"
                >
                  {doctorsList.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name} ({d.specialty})
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="mt-5 grid gap-3 text-sm text-slate-600">
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3">
                <span className="flex items-center gap-2 font-semibold text-slate-500">
                  <CalendarDays className="h-4 w-4 text-sky-600" />
                  Mã cuộc hẹn
                </span>
                <span className="font-bold text-slate-950">#{appointmentId}</span>
              </div>
              <div className="flex items-center justify-between rounded-2xl bg-slate-50 px-4 py-3">
                <span className="flex items-center gap-2 font-semibold text-slate-500">
                  <Activity className="h-4 w-4 text-emerald-600" />
                  Trạng thái
                </span>
                <span className={`font-bold ${isConnected ? 'text-emerald-600' : isCalling ? 'text-amber-600' : isBusy ? 'text-rose-600' : 'text-emerald-600'}`}>
                  {isConnected ? 'Đang kết nối' : isCalling ? 'Đang gọi...' : isBusy ? 'Bác sĩ bận' : 'Sẵn sàng'}
                </span>
              </div>
            </div>
          </div>

          {/* Lịch sử khám bệnh (Chỉ hiển thị cho Bác sĩ) */}
          {authUser?.role === 'DOCTOR' && (
            <div className="flex flex-col overflow-hidden rounded-[2rem] border border-slate-100 bg-white shadow-[0_20px_60px_rgba(15,23,42,0.06)]">
              <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                <div>
                  <p className="text-xs font-bold uppercase tracking-[0.24em] text-slate-500">Bệnh án</p>
                  <h3 className="mt-1 text-lg font-black tracking-tight text-slate-950">Lịch sử khám AI</h3>
                </div>
                <button
                  onClick={loadPatientHistory}
                  disabled={loadingHistory}
                  className="rounded-full bg-sky-50 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-sky-700 hover:bg-sky-100 transition"
                >
                  {loadingHistory ? 'Đang tải...' : showHistory ? 'Cập nhật' : 'Xem lịch sử'}
                </button>
              </div>
              
              {showHistory && (
                <div className="max-h-[300px] overflow-y-auto bg-slate-50/60 p-4 space-y-4">
                  {medicalHistory.length === 0 ? (
                     <p className="text-center text-sm text-slate-500 py-4">Bệnh nhân chưa có lịch sử khám.</p>
                  ) : (
                    medicalHistory.map((hist: any) => (
                      <div key={hist.id} className="rounded-2xl border border-slate-200 bg-white p-3">
                        <div className="flex justify-between items-center mb-2">
                          <span className="text-xs font-bold text-slate-900">{new Date(hist.appointmentDate).toLocaleDateString('vi-VN')}</span>
                          <span className="text-[10px] font-semibold text-slate-500">{hist.doctor?.fullName}</span>
                        </div>
                        {hist.prescriptions?.map((p: any) => (
                          <div key={p.id} className="mb-2">
                            <p className="text-[11px] font-bold text-sky-700">Chẩn đoán:</p>
                            <p className="text-xs text-slate-700 mb-1">{p.diagnosis}</p>
                            <p className="text-[11px] font-bold text-emerald-700">Đơn thuốc:</p>
                            <p className="text-xs text-slate-700">{p.medicines}</p>
                          </div>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              )}
            </div>
          )}

          {/* Chat */}
          <div className="flex h-[500px] flex-col overflow-hidden rounded-[2rem] border border-slate-100 bg-white shadow-[0_20px_60px_rgba(15,23,42,0.06)]">
            <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.24em] text-slate-500">Chat</p>
                <h3 className="mt-1 text-lg font-black tracking-tight text-slate-950">Trao đổi trực tuyến</h3>
              </div>
              <div className="rounded-full border border-sky-100 bg-sky-50 px-3 py-1 text-[11px] font-bold uppercase tracking-[0.2em] text-sky-700">Real-time</div>
            </div>
            <div className="flex-1 overflow-y-auto bg-slate-50/60 p-4">
              {messages.length === 0 ? (
                <div className="mx-auto flex h-full max-w-[220px] flex-col items-center justify-center text-center">
                  <div className="grid h-14 w-14 place-items-center rounded-3xl bg-white text-sky-600 shadow-sm">
                    <ShieldCheck className="h-6 w-6" />
                  </div>
                  <h4 className="mt-4 text-sm font-bold text-slate-950">Chưa có tin nhắn</h4>
                  <p className="mt-2 text-xs leading-6 text-slate-500">Bắt đầu câu hỏi đầu tiên để phiên khám trông giống một workspace thực tế hơn.</p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {messages.map((msg, i) => {
                    const isMe = msg.senderId
                      ? msg.senderId === authUser?.id
                      : msg.sender === (authUser?.role === 'DOCTOR' ? 'doctor' : 'patient');
                      
                    return (
                      <div key={i} className={`flex gap-2 mb-2 ${isMe ? 'justify-end' : 'justify-start'}`}>
                        {!isMe && (
                          <div className="h-8 w-8 rounded-full bg-slate-200 grid place-items-center flex-shrink-0 text-[10px] font-bold text-slate-500">
                             {msg.sender === 'doctor' ? 'BS' : 'BN'}
                          </div>
                        )}
                        <div className={`flex flex-col gap-1 max-w-[80%] ${isMe ? 'items-end' : 'items-start'}`}>
                          {msg.type === 'IMAGE' ? (
                            <div className={`overflow-hidden rounded-2xl shadow-sm border border-slate-100 ${isMe ? 'bg-sky-50' : 'bg-slate-50'}`}>
                              <img src={msg.text} alt="Shared Medical Document" className="w-full h-auto object-contain cursor-zoom-in" onClick={() => window.open(msg.text, '_blank')} />
                            </div>
                          ) : (
                            <div className={`rounded-3xl px-4 py-3 text-sm font-medium shadow-sm ${isMe ? 'rounded-tr-md bg-gradient-to-r from-sky-600 to-cyan-600 text-white' : 'rounded-tl-md bg-slate-100 text-slate-800'}`}>
                              {msg.text}
                            </div>
                          )}
                          <span className="mx-1 text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-400">{msg.time}</span>
                        </div>
                      </div>
                    );
                  })}
                  <div ref={chatEndRef} />
                </div>
              )}
            </div>
            <form onSubmit={handleSend} className="border-t border-slate-100 bg-white p-4">
              <div className="flex items-center gap-2 rounded-3xl border border-slate-200 bg-slate-50 px-3 py-2.5 focus-within:border-sky-300 focus-within:bg-white">
                <label className="cursor-pointer grid h-9 w-9 shrink-0 place-items-center rounded-full text-slate-400 transition hover:bg-slate-200 hover:text-slate-700">
                  <Image className="h-4 w-4" />
                  <input type="file" accept="image/*" className="hidden" onChange={handleFileUpload} />
                </label>
                <input
                  type="text"
                  value={chatInput}
                  onChange={(e) => setChatInput(e.target.value)}
                  placeholder="Nhập nội dung gửi bác sĩ..."
                  className="w-full bg-transparent text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={!chatInput.trim()}
                  className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-slate-950 text-white transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Send className="h-4 w-4" />
                </button>
              </div>
            </form>
          </div>
        </aside>
      </main>

      {/* 📅 MODAL ĐẶT LỊCH THEO KHUNG GIỜ */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-[999] flex items-center justify-center bg-black/50 px-4 py-6 backdrop-blur-sm">
          <div className="w-full max-w-lg overflow-hidden rounded-3xl bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.2em] text-sky-600">Đặt lịch trực tuyến</p>
                <h3 className="text-xl font-black text-slate-900">Chọn khung giờ khám bệnh</h3>
              </div>
              <button
                onClick={() => setShowScheduleModal(false)}
                className="grid h-9 w-9 place-items-center rounded-full bg-slate-100 text-slate-500 hover:bg-slate-200"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleScheduleSubmit} className="mt-5 space-y-4">
              {/* Dropdown Chọn Bác Sĩ */}
              <div>
                <label className="block text-xs font-bold uppercase tracking-[0.18em] text-slate-500 mb-1.5">
                  Bác sĩ phụ trách tư vấn
                </label>
                <select
                  value={selectedDoctorId}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    setSelectedDoctorId(id);
                    const found = doctorsList.find((d) => d.id === id);
                    if (found) setDoctor(found);
                  }}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-bold text-slate-800 focus:border-sky-500 focus:outline-none"
                >
                  {doctorsList.map((doc) => (
                    <option key={doc.id} value={doc.id}>
                      {doc.name} — {doc.specialty}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold uppercase tracking-[0.18em] text-slate-500 mb-1.5">
                  Ngày khám
                </label>
                <input
                  type="date"
                  value={scheduleDate}
                  min={new Date().toISOString().split('T')[0]}
                  onChange={(e) => setScheduleDate(e.target.value)}
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm font-semibold text-slate-800 focus:border-sky-500 focus:outline-none"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="block text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                    Khung giờ tư vấn
                  </label>
                  {loadingSlots && <span className="text-[10px] font-bold text-sky-600 animate-pulse">Đang tải...</span>}
                </div>
                
                <div className="grid grid-cols-3 gap-2.5">
                  {!loadingSlots && availableSlots.length === 0 && (
                    <div className="col-span-full py-3 text-center text-xs font-semibold text-slate-500 bg-slate-50 rounded-xl border border-slate-100">
                      Bác sĩ không có lịch rảnh vào ngày này.
                    </div>
                  )}
                  {availableSlots.map((slot) => {
                    const isSelected = selectedSlot?.startTime === slot.startTime;
                    return (
                      <button
                        key={`${slot.startTime}-${slot.endTime}`}
                        type="button"
                        onClick={() => setSelectedSlot(slot)}
                        className={`rounded-2xl border py-3 text-xs font-bold transition ${isSelected
                            ? 'border-sky-600 bg-sky-600 text-white shadow-md'
                            : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                          }`}
                      >
                        {slot.startTime} - {slot.endTime}
                      </button>
                    );
                  })}
                </div>
              </div>

              {bookingMessage && (
                <div
                  className={`rounded-2xl p-3.5 text-xs font-bold ${bookingMessage.type === 'success' ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-rose-50 text-rose-700 border border-rose-200'
                    }`}
                >
                  {bookingMessage.text}
                </div>
              )}

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowScheduleModal(false)}
                  className="flex-1 rounded-full border border-slate-200 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={bookingLoading}
                  className="flex-1 rounded-full bg-sky-600 py-3 text-sm font-bold text-white shadow-lg transition hover:bg-sky-700 disabled:opacity-50"
                >
                  {bookingLoading ? 'Đang kiểm tra...' : 'Xác nhận đặt lịch'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}


      {/* ═══ MODAL KÊ ĐƠN THUỐC & CHẨN ĐOÁN (Chỉ dành cho Bác sĩ) ═══ */}
      {showPrescriptionModal && authUser?.role === 'DOCTOR' && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm">
          <div className="w-full max-w-2xl animate-[slideUp_0.3s_cubic-bezier(0.16,1,0.3,1)] rounded-[2rem] bg-white p-8 shadow-2xl">
            <div className="mb-6 flex items-center justify-between">
              <div>
                <h3 className="text-2xl font-black tracking-tight text-slate-900">Kết luận khám & Kê đơn</h3>
                <p className="text-sm font-medium text-slate-500">Hoàn tất quy trình khám cho bệnh nhân</p>
              </div>
            </div>

            {prescriptionMessage && (
              <div className={`mb-4 rounded-2xl p-4 text-sm font-semibold ${prescriptionMessage.type === 'success' ? 'bg-emerald-50 text-emerald-600' : 'bg-rose-50 text-rose-600'}`}>
                {prescriptionMessage.text}
              </div>
            )}

            <form onSubmit={handlePrescriptionSubmit} className="space-y-6">
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                  Chẩn đoán bệnh
                </label>
                <textarea
                  required
                  value={diagnosis}
                  onChange={(e) => setDiagnosis(e.target.value)}
                  placeholder="Ghi rõ chẩn đoán bệnh tình của bệnh nhân..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium focus:border-sky-500 focus:bg-white focus:outline-none"
                  rows={3}
                />
              </div>

              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-[0.18em] text-slate-500">
                  Đơn thuốc & Lời khuyên
                </label>
                <textarea
                  required
                  value={medicines}
                  onChange={(e) => setMedicines(e.target.value)}
                  placeholder="VD: 1. Panadol 500mg (2 viên/ngày)&#10;2. Oresol (1 gói/ngày)&#10;Nghỉ ngơi nhiều, uống đủ nước..."
                  className="w-full rounded-2xl border border-slate-200 bg-slate-50 p-4 text-sm font-medium focus:border-emerald-500 focus:bg-white focus:outline-none"
                  rows={4}
                />
              </div>

              <div className="flex gap-4 pt-4">
                <button
                  type="submit"
                  disabled={prescriptionLoading}
                  className="flex-1 rounded-full bg-slate-900 py-3.5 text-sm font-bold text-white shadow-lg transition hover:bg-slate-800 disabled:opacity-50"
                >
                  {prescriptionLoading ? 'Đang lưu...' : 'Lưu & Gửi cho bệnh nhân'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default Clinic;
