import {
  Activity,
  AlertTriangle,
  Camera,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  FileImage,
  FileText,
  Loader2,
  Maximize2,
  Mic,
  Plus,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  UserCheck,
  Video,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  analyzeUploadedIntake,
  analyzeDistressVideo,
  fetchFacilityRedAlerts,
  synthesizeTriage,
  transcribeLiveVoice,
} from "../api/hospiqApi";
import type {
  ArrivalMode,
  CentralizedUploadResponse,
  FacilityRedAlertSummary,
  SpeakerSegment,
  TriageRecord,
  VideoTriageResponse,
  VoiceLanguage,
  VoiceTask,
} from "../types/hospiq";
import {
  generateSyntheticInjuryImage,
  generateSyntheticWavSample,
} from "../utils/demoSampleGenerators";
import DualTranscriptPanel from "./DualTranscriptPanel";
import LiveVoiceRecorder from "./LiveVoiceRecorder";
import MediaDropzone from "./MediaDropzone";
import { VisualSeverityBadge } from "./SeverityBadge";
import { ConfidencePill, ErrorBanner, LoadingPanel } from "./StatusFeedback";

type IntakeModalityTab = "voice" | "image" | "video";

interface UploadedIntakeItem {
  id: string;
  file: File;
  previewUrl: string | null;
  isImage: boolean;
  isPdf: boolean;
  isLowRes: boolean;
  dimensionsLabel: string | null;
  result: CentralizedUploadResponse | null;
  extractedAge: string;
  extractedSex: string;
  loading: boolean;
  error: string;
  verified: boolean;
}

interface MultimodalIntakeWorkspaceProps {
  staffName: string;
  onTriageCreated: (record: TriageRecord) => void;
}

function normalizeSexCode(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === "m" || cleaned === "male") return "M";
  if (cleaned === "f" || cleaned === "female") return "F";
  if (cleaned === "other" || cleaned === "o") return "Other";
  return "";
}

function isAbnormalLabFinding(text: string): "HIGH" | "LOW" | "ABNORMAL" | null {
  if (!text.trim()) return null;
  if (/(?:\bhigh\b|\belevated\b|\(\s*H\s*\)|\[\s*H\s*\]|:\s*H\b)/i.test(text)) {
    return "HIGH";
  }
  if (/(?:\blow\b|\bdecreased\b|\(\s*L\s*\)|\[\s*L\s*\]|:\s*L\b)/i.test(text)) {
    return "LOW";
  }
  if (/(?:\babnormal\b|\bcritical\b|\bpositive\b|\breactive\b)/i.test(text)) {
    return "ABNORMAL";
  }
  return null;
}

function AutoResizeTextarea({
  value,
  onChange,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [value]);

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      className={`overflow-hidden resize-none ${className ?? ""}`}
    />
  );
}

function inferDemographicsFromDocument(
  result: CentralizedUploadResponse
): { age: string; sex: string } {
  const doc = result.document_result as
    | (NonNullable<CentralizedUploadResponse["document_result"]> & {
        patient_age?: string | number | null;
        age?: string | number | null;
        patient_sex?: string | null;
        patient_gender?: string | null;
        sex?: string | null;
        gender?: string | null;
      })
    | undefined
    | null;

  if (!doc) return { age: "", sex: "" };

  let detectedAge = "";
  let detectedSex = "";

  // 1. Direct fields returned by backend OCR/Vision extraction
  const rawAge = doc.patient_age ?? doc.age;
  if (rawAge !== undefined && rawAge !== null && String(rawAge).trim() !== "") {
    const numMatch = String(rawAge).match(/\d{1,3}/);
    if (numMatch) detectedAge = numMatch[0];
  }

  detectedSex =
    normalizeSexCode(doc.patient_sex) ||
    normalizeSexCode(doc.patient_gender) ||
    normalizeSexCode(doc.sex) ||
    normalizeSexCode(doc.gender);

  // 2. Fallback scan across all text returned in the API payload
  const combinedText = [
    doc.patient_name ?? "",
    doc.summary ?? "",
    result.classification_reasoning ?? "",
    ...(doc.findings ?? []),
    ...(doc.unclear_fields ?? []),
  ].join(" ");

  if (!detectedAge) {
    const agePatterns = [
      /\b(\d{1,3})\s*(?:yrs?|years?|y\/o|yo)\b/i,
      /\b(\d{1,3})\s*\/\s*(?:M|F|Male|Female)\b/i,
      /\bage(?:\s*\/\s*sex)?\s*[:\-]?\s*(\d{1,3})\b/i,
    ];
    for (const pattern of agePatterns) {
      const match = combinedText.match(pattern);
      if (match?.[1]) {
        const parsed = Number(match[1]);
        if (parsed >= 0 && parsed <= 120) {
          detectedAge = String(parsed);
          break;
        }
      }
    }
  }

  if (!detectedSex) {
    const slashGenderMatch = combinedText.match(
      /\b\d{1,3}\s*(?:yrs?|years?)?\s*\/\s*(M|F|Male|Female)\b/i
    );
    if (slashGenderMatch?.[1]) {
      detectedSex = normalizeSexCode(slashGenderMatch[1]);
    }
  }

  if (!detectedSex) {
    const explicitGenderMatch = combinedText.match(
      /\b(?:sex|gender)\s*[:\-]?\s*(Male|Female|M|F|Other)\b/i
    );
    if (explicitGenderMatch?.[1]) {
      detectedSex = normalizeSexCode(explicitGenderMatch[1]);
    }
  }

  if (!detectedSex) {
    if (/\b(female|woman|girl)\b/i.test(combinedText)) {
      detectedSex = "F";
    } else if (/\b(male|man|boy)\b/i.test(combinedText)) {
      detectedSex = "M";
    } else if (
      /^(?:mrs|ms|miss|smt|kumari)\.?\s+/i.test(
        (doc.patient_name ?? "").trim()
      )
    ) {
      detectedSex = "F";
    } else if (
      /^(?:mr|shri|master)\.?\s+/i.test((doc.patient_name ?? "").trim())
    ) {
      detectedSex = "M";
    }
  }

  return { age: detectedAge, sex: detectedSex };
}

export default function MultimodalIntakeWorkspace({
  staffName,
  onTriageCreated,
}: MultimodalIntakeWorkspaceProps) {
  const [activeModality, setActiveModality] =
    useState<IntakeModalityTab>("voice");

  // Patient Context
  const [patientName, setPatientName] = useState(
    "Walk-in Patient (Synthetic)"
  );
  const [age, setAge] = useState("54");
  const [sex, setSex] = useState("M");
  const [arrivalMode, setArrivalMode] =
    useState<ArrivalMode>("Walk-in");

  // Voice Intake
  const [voiceFile, setVoiceFile] = useState<File | null>(null);
  const [voiceTranscript, setVoiceTranscript] = useState("");
  const [voiceSegments, setVoiceSegments] = useState<SpeakerSegment[]>([]);
  const [voiceDetectedLang, setVoiceDetectedLang] = useState<string>("auto");
  const [voiceRecordingBusy, setVoiceRecordingBusy] = useState(false);
  const [voiceVerified, setVoiceVerified] = useState(false);
  const [voiceLoading, setVoiceLoading] = useState(false);
  const [voiceLanguage, setVoiceLanguage] = useState<VoiceLanguage>("auto");
  const [voiceTask, setVoiceTask] = useState<VoiceTask>("transcribe");

  // Unified Multi-File Image / Clinical Document Upload
  const [uploadItems, setUploadItems] = useState<UploadedIntakeItem[]>([]);
  const [selectedUploadId, setSelectedUploadId] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const [previewModalOpen, setPreviewModalOpen] = useState(false);
  const [previewZoom, setPreviewZoom] = useState(1);
  const [previewRotation, setPreviewRotation] = useState(0);

  // Video Distress Detection
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [zoneLabel, setZoneLabel] = useState("ED Waiting Bay");
  const [videoResult, setVideoResult] =
    useState<VideoTriageResponse | null>(null);
  const [videoLoading, setVideoLoading] = useState(false);
  const [webcamActive, setWebcamActive] = useState(false);
  const [webcamCountdown, setWebcamCountdown] = useState(0);

  // Synthesis
  const [synthesizing, setSynthesizing] = useState(false);
  const [error, setError] = useState("");
  const [facilityRedAlerts, setFacilityRedAlerts] = useState<FacilityRedAlertSummary[]>([]);

  useEffect(() => {
    let active = true;
    void fetchFacilityRedAlerts()
      .then((items) => {
        if (active) setFacilityRedAlerts(items);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);
  const webcamTimerRef = useRef<number | null>(null);
  const uploadItemsRef = useRef<UploadedIntakeItem[]>([]);

  useEffect(() => {
    uploadItemsRef.current = uploadItems;
  }, [uploadItems]);

  // Clean up all object URLs on unmount
  useEffect(() => {
    return () => {
      uploadItemsRef.current.forEach((item) => {
        if (item.previewUrl) {
          URL.revokeObjectURL(item.previewUrl);
        }
      });
    };
  }, []);

  const selectedUploadItem =
    uploadItems.find((item) => item.id === selectedUploadId) ??
    uploadItems[0] ??
    null;

  // Close preview lightbox on Escape key
  useEffect(() => {
    if (!previewModalOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setPreviewModalOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [previewModalOpen]);

  const stopWebcamHardware = () => {
    if (webcamTimerRef.current !== null) {
      window.clearInterval(webcamTimerRef.current);
      webcamTimerRef.current = null;
    }

    if (webcamStreamRef.current) {
      webcamStreamRef.current.getTracks().forEach((track) => track.stop());
      webcamStreamRef.current = null;
    }

    if (webcamVideoRef.current) {
      webcamVideoRef.current.srcObject = null;
    }

    setWebcamActive(false);
    setWebcamCountdown(0);
  };

  useEffect(() => {
    return () => {
      if (webcamTimerRef.current !== null) {
        window.clearInterval(webcamTimerRef.current);
      }

      webcamStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // --------------------------------------------------
  // VOICE HANDLERS
  // --------------------------------------------------

  const handleTranscribeFile = async (
    fileToProcess: File | null
  ) => {
    if (!fileToProcess) return;

    setVoiceLoading(true);
    setError("");

    try {
      const res = await transcribeLiveVoice(fileToProcess, staffName, {
        language: voiceLanguage,
        task: voiceTask,
      });
      setVoiceTranscript(res.english_transcript || res.transcript);
      setVoiceSegments(res.segments || []);
      setVoiceDetectedLang(res.conversation_patient_language || res.language || voiceLanguage);
      setVoiceVerified(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Voice transcription failed"
      );
    } finally {
      setVoiceLoading(false);
    }
  };

  const handleLoadSampleAudio = async () => {
    const sample = generateSyntheticWavSample();
    setVoiceFile(sample);
    await handleTranscribeFile(sample);
  };

  // --------------------------------------------------
  // MULTI-FILE IMAGE & DOCUMENT HELPERS
  // --------------------------------------------------

  const inspectImageResolution = (
    itemId: string,
    previewUrl: string
  ) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth;
      const h = img.naturalHeight;
      const isLowRes = w < 650 || h < 650;
      setUploadItems((prev) =>
        prev.map((item) =>
          item.id === itemId
            ? {
                ...item,
                isLowRes,
                dimensionsLabel: `${w} × ${h}px`,
              }
            : item
        )
      );
    };
    img.src = previewUrl;
  };

  const addFilesToQueue = (incomingFiles: File[]) => {
    if (incomingFiles.length === 0) return;

    setError("");

    const allowedExtensions = [
      ".jpg",
      ".jpeg",
      ".png",
      ".webp",
      ".pdf",
      ".docx",
    ];

    const newItems: UploadedIntakeItem[] = [];
    const rejectedMessages: string[] = [];

    incomingFiles.forEach((file, idx) => {
      const lowerName = file.name.toLowerCase();
      const validExt = allowedExtensions.some((ext) =>
        lowerName.endsWith(ext)
      );

      if (!validExt) {
        rejectedMessages.push(
          `"${file.name}": unsupported format (use JPG, PNG, WEBP, PDF, or DOCX).`
        );
        return;
      }

      if (file.size > 10 * 1024 * 1024) {
        rejectedMessages.push(
          `"${file.name}": exceeds 10 MB limit.`
        );
        return;
      }

      const isImage =
        file.type.startsWith("image/") ||
        [".jpg", ".jpeg", ".png", ".webp"].some((ext) =>
          lowerName.endsWith(ext)
        );
      const isPdf =
        file.type === "application/pdf" || lowerName.endsWith(".pdf");

      const previewUrl =
        isImage || isPdf ? URL.createObjectURL(file) : null;

      const id = `${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`;

      newItems.push({
        id,
        file,
        previewUrl,
        isImage,
        isPdf,
        isLowRes: false,
        dimensionsLabel: null,
        result: null,
        extractedAge: "",
        extractedSex: "",
        loading: false,
        error: "",
        verified: false,
      });

      if (isImage && previewUrl) {
        inspectImageResolution(id, previewUrl);
      }
    });

    if (rejectedMessages.length > 0) {
      setError(rejectedMessages.join(" "));
    }

    if (newItems.length > 0) {
      setUploadItems((prev) => [...prev, ...newItems]);
      setSelectedUploadId(newItems[newItems.length - 1].id);
    }
  };

  // Global Clipboard Paste (Ctrl + V) when Image & Document tab is active
  useEffect(() => {
    if (activeModality !== "image") return;

    const handleWindowPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }

      const clipboardItems = event.clipboardData?.items;
      if (!clipboardItems) return;

      const pastedFiles: File[] = [];
      for (let i = 0; i < clipboardItems.length; i += 1) {
        const clipItem = clipboardItems[i];
        if (clipItem.kind === "file") {
          const blobFile = clipItem.getAsFile();
          if (blobFile) {
            const ext =
              blobFile.type === "image/png"
                ? "png"
                : blobFile.type === "image/webp"
                  ? "webp"
                  : blobFile.type === "application/pdf"
                    ? "pdf"
                    : "jpg";
            const namedFile =
              blobFile.name && blobFile.name !== "image.png"
                ? blobFile
                : new File(
                    [blobFile],
                    `pasted_intake_${new Date().toISOString().slice(11, 19).replace(/:/g, "")}.${ext}`,
                    { type: blobFile.type }
                  );
            pastedFiles.push(namedFile);
          }
        }
      }

      if (pastedFiles.length > 0) {
        event.preventDefault();
        addFilesToQueue(pastedFiles);
      }
    };

    window.addEventListener("paste", handleWindowPaste);
    return () => {
      window.removeEventListener("paste", handleWindowPaste);
    };
  }, [activeModality]);

  const handleRemoveUploadItem = (idToRemove: string) => {
    setUploadItems((prev) => {
      const target = prev.find((item) => item.id === idToRemove);
      if (target?.previewUrl) {
        URL.revokeObjectURL(target.previewUrl);
      }
      const next = prev.filter((item) => item.id !== idToRemove);
      if (selectedUploadId === idToRemove) {
        setSelectedUploadId(next[0]?.id ?? null);
      }
      return next;
    });
  };

  const analyzeSingleItem = async (
    item: UploadedIntakeItem,
    customNote = ""
  ) => {
    setUploadItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id
          ? { ...entry, loading: true, error: "", verified: false }
          : entry
      )
    );

    try {
      const result = await analyzeUploadedIntake(
        item.file,
        customNote
      );

      const inferred = inferDemographicsFromDocument(result);

      setUploadItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? {
                ...entry,
                loading: false,
                result,
                extractedAge: inferred.age,
                extractedSex: inferred.sex,
                verified: result.detected_type === "INJURY_PHOTO",
              }
            : entry
        )
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Upload analysis failed";
      setUploadItems((prev) =>
        prev.map((entry) =>
          entry.id === item.id
            ? { ...entry, loading: false, error: msg }
            : entry
        )
      );
    }
  };

  const handleAnalyzePendingUploads = async () => {
    const pendingItems = uploadItems.filter(
      (item) => !item.result && !item.loading
    );
    const targets =
      pendingItems.length > 0
        ? pendingItems
        : selectedUploadItem
          ? [selectedUploadItem]
          : [];

    if (targets.length === 0) return;

    setError("");
    await Promise.all(targets.map((item) => analyzeSingleItem(item)));
  };

  const handleLoadSampleImage = async (
    kind: "critical_laceration" | "moderate_sprain"
  ) => {
    setError("");

    try {
      const sample = await generateSyntheticInjuryImage(kind);
      const previewUrl = URL.createObjectURL(sample);
      const id = `sample-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const newItem: UploadedIntakeItem = {
        id,
        file: sample,
        previewUrl,
        isImage: true,
        isPdf: false,
        isLowRes: false,
        dimensionsLabel: null,
        result: null,
        extractedAge: "",
        extractedSex: "",
        loading: true,
        error: "",
        verified: false,
      };

      inspectImageResolution(id, previewUrl);

      setUploadItems((prev) => [...prev, newItem]);
      setSelectedUploadId(id);

      const note =
        kind === "critical_laceration"
          ? "Deep bleeding forearm laceration after fall"
          : "Swollen left ankle after twist on stairs";

      const result = await analyzeUploadedIntake(sample, note);

      setUploadItems((prev) =>
        prev.map((entry) =>
          entry.id === id
            ? {
                ...entry,
                loading: false,
                result,
                verified: true,
              }
            : entry
        )
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Failed to generate or analyze sample image"
      );
    }
  };

  // Inline HITL editing helpers for Clinical Document fields
  const updateDocumentField = (
    itemId: string,
    field: "patient_name" | "document_date" | "summary",
    value: string
  ) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              [field]: value || null,
            },
          },
        };
      })
    );
  };

  const updateExtractedDemographicField = (
    itemId: string,
    field: "extractedAge" | "extractedSex",
    value: string
  ) => {
    setUploadItems((prev) =>
      prev.map((item) =>
        item.id === itemId
          ? { ...item, [field]: value, verified: false }
          : item
      )
    );
  };

  const handleApplyDemographicsFromItem = (item: UploadedIntakeItem) => {
    const docName = item.result?.document_result?.patient_name?.trim();
    if (docName) {
      setPatientName(docName);
    }
    if (item.extractedAge.trim()) {
      setAge(item.extractedAge.trim());
    }
    if (item.extractedSex.trim()) {
      setSex(item.extractedSex.trim());
    }
  };

  const updateMedicineField = (
    itemId: string,
    medIndex: number,
    field:
      | "medicine_name"
      | "strength"
      | "dosage"
      | "frequency"
      | "route"
      | "food_instruction"
      | "duration",
    value: string
  ) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        const nextMedicines = item.result.document_result.medicines.map(
          (med, idx) =>
            idx === medIndex ? { ...med, [field]: value || null } : med
        );
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              medicines: nextMedicines,
            },
          },
        };
      })
    );
  };

  const handleAddMedicineRow = (itemId: string) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        const newMed = {
          medicine_name: "",
          strength: null,
          dosage: null,
          frequency: null,
          route: null,
          food_instruction: null,
          duration: null,
          additional_instructions: null,
          confidence: 1.0,
          unclear_fields: [],
        };
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              medicines: [
                ...item.result.document_result.medicines,
                newMed,
              ],
            },
          },
        };
      })
    );
  };

  const handleDeleteMedicineRow = (itemId: string, medIndex: number) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        const nextMedicines = item.result.document_result.medicines.filter(
          (_, idx) => idx !== medIndex
        );
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              medicines: nextMedicines,
            },
          },
        };
      })
    );
  };

  const updateFindingText = (
    itemId: string,
    findingIndex: number,
    value: string
  ) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        const nextFindings = item.result.document_result.findings.map(
          (f, idx) => (idx === findingIndex ? value : f)
        );
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              findings: nextFindings,
            },
          },
        };
      })
    );
  };

  const handleAddFindingRow = (itemId: string) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              findings: [...item.result.document_result.findings, ""],
            },
          },
        };
      })
    );
  };

  const handleDeleteFindingRow = (itemId: string, findingIndex: number) => {
    setUploadItems((prev) =>
      prev.map((item) => {
        if (item.id !== itemId || !item.result?.document_result) {
          return item;
        }
        const nextFindings = item.result.document_result.findings.filter(
          (_, idx) => idx !== findingIndex
        );
        return {
          ...item,
          verified: false,
          result: {
            ...item.result,
            document_result: {
              ...item.result.document_result,
              findings: nextFindings,
            },
          },
        };
      })
    );
  };

  const toggleDocumentVerified = (itemId: string) => {
    setUploadItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, verified: !item.verified } : item
      )
    );
  };

  const openFullPreview = () => {
    setPreviewZoom(1);
    setPreviewRotation(0);
    setPreviewModalOpen(true);
  };

  // --------------------------------------------------
  // VIDEO HANDLERS
  // --------------------------------------------------

  const handleAnalyzeVideo = async (
    fileToAnalyze: File | null = videoFile
  ) => {
    if (!fileToAnalyze) return;

    setVideoLoading(true);
    setError("");

    try {
      const result = await analyzeDistressVideo(
        fileToAnalyze,
        zoneLabel
      );

      setVideoResult(result);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "OpenCV video analysis failed"
      );
    } finally {
      setVideoLoading(false);
    }
  };

  const handleStartWebcam5s = async () => {
    if (
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === "undefined"
    ) {
      setError(
        "Live webcam capture requires getUserMedia and MediaRecorder in Chrome/Edge."
      );
      return;
    }

    stopWebcamHardware();
    setError("");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: true,
        audio: false,
      });

      webcamStreamRef.current = stream;
      setWebcamActive(true);
      setWebcamCountdown(5);

      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = stream;
        void webcamVideoRef.current.play();
      }

      const mimeType = MediaRecorder.isTypeSupported(
        "video/webm;codecs=vp8"
      )
        ? "video/webm;codecs=vp8"
        : MediaRecorder.isTypeSupported("video/webm")
          ? "video/webm"
          : "";

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      const chunks: BlobPart[] = [];

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onstop = () => {
        stopWebcamHardware();

        const blob = new Blob(chunks, {
          type: recorder.mimeType || "video/webm",
        });

        const captured = new File(
          [blob],
          "webcam_distress_5s.webm",
          {
            type: blob.type || "video/webm",
          }
        );

        setVideoFile(captured);
        void handleAnalyzeVideo(captured);
      };

      recorder.start(250);

      let remaining = 5;

      webcamTimerRef.current = window.setInterval(() => {
        remaining -= 1;
        setWebcamCountdown(Math.max(0, remaining));

        if (remaining <= 0 && recorder.state !== "inactive") {
          recorder.stop();
        }
      }, 1000);
    } catch (err) {
      stopWebcamHardware();

      setError(
        err instanceof Error
          ? err.message
          : "Webcam permission denied or unavailable."
      );
    }
  };

  // --------------------------------------------------
  // COMPOSITE TRIAGE SYNTHESIS (MULTI-FILE SUPPORT)
  // --------------------------------------------------

  const runTriageSynthesis = async (
    markVoiceVerifiedNow = false
  ) => {
    const cleanedTranscript = voiceTranscript.trim();

    if (markVoiceVerifiedNow && cleanedTranscript) {
      setVoiceVerified(true);
    }

    const effectiveVoiceReady =
      Boolean(cleanedTranscript) &&
      (voiceVerified || markVoiceVerifiedNow);

    if (cleanedTranscript && !effectiveVoiceReady) {
      setError(
        "Staff HITL rule: review the edited voice transcript and click Verify & Analyze."
      );
      return;
    }

    const severityRank: Record<string, number> = {
      CRITICAL: 4,
      HIGH: 3,
      MODERATE: 2,
      LOW: 1,
    };

    const analyzedInjuries = uploadItems
      .filter(
        (item) =>
          item.result?.detected_type === "INJURY_PHOTO" &&
          item.result.image_result
      )
      .map((item) => item.result!.image_result!);

    const primaryImageResult =
      analyzedInjuries.length > 0
        ? analyzedInjuries.reduce((best, curr) =>
            (severityRank[curr.visual_severity] ?? 0) >
            (severityRank[best.visual_severity] ?? 0)
              ? curr
              : best
          )
        : null;

    const extraInjuryNotes = analyzedInjuries
      .filter((img) => img !== primaryImageResult)
      .map(
        (img) =>
          `[Additional Injury Photo - ${img.visual_severity} (${img.suggested_department})]: ${img.finding_summary}`
      );

    const analyzedDocuments = uploadItems
      .filter(
        (item) =>
          item.result?.detected_type === "CLINICAL_DOCUMENT" &&
          item.result.document_result
      )
      .map((item) => ({
        fileName: item.file.name,
        doc: item.result!.document_result!,
      }));

    const docContextParts: string[] = [];
    let extractedDocPatientName: string | null = null;

    analyzedDocuments.forEach(({ fileName, doc }) => {
      if (!extractedDocPatientName && doc.patient_name) {
        extractedDocPatientName = doc.patient_name;
      }

      docContextParts.push(
        `[Clinical Document (${fileName}) - ${doc.document_type}]: ${doc.summary || "Uploaded clinical document analyzed."}`
      );
      const validFindings = (doc.findings ?? [])
        .map((f) => f.trim())
        .filter(Boolean);
      if (validFindings.length > 0) {
        docContextParts.push(`Findings: ${validFindings.join("; ")}`);
      }
      const validMeds = (doc.medicines ?? []).filter(
        (m) =>
          m.medicine_name?.trim() ||
          m.strength?.trim() ||
          m.dosage?.trim()
      );
      if (validMeds.length > 0) {
        const medsList = validMeds
          .map(
            (m) =>
              `${m.medicine_name || "Unknown"} (${[m.strength, m.dosage, m.frequency, m.duration].filter(Boolean).join(", ")})`
          )
          .join("; ");
        docContextParts.push(`Medicines: ${medsList}`);
      }
    });

    const combinedClinicalContext = [
      effectiveVoiceReady ? cleanedTranscript : "",
      ...docContextParts,
      ...extraInjuryNotes,
    ]
      .filter(Boolean)
      .join("\n\n");

    if (
      !combinedClinicalContext &&
      !primaryImageResult &&
      !videoResult
    ) {
      setError(
        "Provide a verified voice transcript, analyzed injury image/document, or video distress scan."
      );
      return;
    }

    setSynthesizing(true);
    setError("");

    try {
      const parsedAge = age.trim() ? Number(age) : null;

      const created = await synthesizeTriage({
        patient_name:
          patientName.trim() ||
          extractedDocPatientName ||
          "Walk-in Patient (Synthetic)",
        age:
          parsedAge !== null && Number.isFinite(parsedAge)
            ? parsedAge
            : null,
        sex: sex.trim() || null,
        arrival_mode: arrivalMode,
        staff_name: staffName,
        voice_transcript: combinedClinicalContext,
        image_result: primaryImageResult,
        video_result: videoResult,
      });

      onTriageCreated(created);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Triage synthesis failed"
      );
    } finally {
      setSynthesizing(false);
    }
  };

  // --------------------------------------------------
  // RESET
  // --------------------------------------------------

  const resetIntakeForm = () => {
    setVoiceFile(null);
    setVoiceTranscript("");
    setVoiceVerified(false);

    uploadItems.forEach((item) => {
      if (item.previewUrl) {
        URL.revokeObjectURL(item.previewUrl);
      }
    });
    setUploadItems([]);
    setSelectedUploadId(null);
    setPreviewModalOpen(false);
    setPreviewZoom(1);
    setPreviewRotation(0);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }

    setVideoFile(null);
    setVideoResult(null);

    setError("");
  };

  const analyzedUploadCount = uploadItems.filter(
    (item) => item.result?.image_result || item.result?.document_result
  ).length;
  const pendingUploadCount = uploadItems.filter(
    (item) => !item.result && !item.loading
  ).length;
  const loadingUploadCount = uploadItems.filter(
    (item) => item.loading
  ).length;
  const anyUploadLoading = loadingUploadCount > 0;
  const hasAnalyzedUpload = analyzedUploadCount > 0;

  // --------------------------------------------------
  // RENDER
  // --------------------------------------------------

  return (
    <div className="space-y-5">
      <ErrorBanner
        error={error}
        onDismiss={() => setError("")}
      />

      {facilityRedAlerts.length > 0 && (
        <div
          role="status"
          className="flex items-start gap-2.5 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs text-red-950"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" />
          <div className="space-y-0.5">
            <p className="font-bold">
              Active RED Facility Alert ({facilityRedAlerts.length}{" "}
              {facilityRedAlerts.length === 1 ? "unit" : "units"})
            </p>
            <p className="text-red-900">
              {facilityRedAlerts
                .slice(0, 3)
                .map((a) => `${a.asset_name} (${a.location}): ${a.message}`)
                .join(" · ")}
            </p>
          </div>
        </div>
      )}

      {/* PATIENT DEMOGRAPHICS */}

      <section className="rounded-xl border border-neutral-300 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-bold text-black">
            Patient Intake Demographics
          </h2>

          <button
            type="button"
            onClick={resetIntakeForm}
            className="text-xs font-semibold text-blue-700 hover:underline"
          >
            Clear All Inputs
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-semibold text-neutral-700">
              Patient Name
            </label>
            <input
              type="text"
              value={patientName}
              onChange={(event) =>
                setPatientName(event.target.value)
              }
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700">
              Age
            </label>
            <input
              type="number"
              min={0}
              max={120}
              value={age}
              onChange={(event) => setAge(event.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700">
              Sex
            </label>
            <select
              value={sex}
              onChange={(event) => setSex(event.target.value)}
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            >
              <option value="M">M</option>
              <option value="F">F</option>
              <option value="Other">Other</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-neutral-700">
              Arrival Mode
            </label>
            <select
              value={arrivalMode}
              onChange={(event) =>
                setArrivalMode(
                  event.target.value as ArrivalMode
                )
              }
              className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
            >
              <option value="Walk-in">Walk-in</option>
              <option value="Ambulance">Ambulance</option>
              <option value="Wheelchair">Wheelchair</option>
            </select>
          </div>
        </div>
      </section>

      {/* MODALITY SWITCHER */}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex flex-wrap rounded-xl border border-neutral-300 bg-white p-1">
          {[
            {
              id: "voice" as const,
              label: "1. Voice Intake",
              Icon: Mic,
              done: voiceVerified,
            },
            {
              id: "image" as const,
              label: "2. Image & Document Triage",
              Icon: FileImage,
              done: hasAnalyzedUpload,
            },
            {
              id: "video" as const,
              label: "3. Video Distress Monitor",
              Icon: Video,
              done: Boolean(videoResult),
            },
          ].map(({ id, label, Icon, done }) => {
            const active = activeModality === id;

            return (
              <button
                key={id}
                type="button"
                onClick={() => setActiveModality(id)}
                className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                  active
                    ? "bg-blue-700 text-white"
                    : "text-neutral-800 hover:bg-neutral-100"
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                <span>{label}</span>

                {done && (
                  <CheckCircle2
                    className={`h-3.5 w-3.5 ${
                      active ? "text-white" : "text-blue-700"
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        <span className="text-xs text-neutral-600">
          Combine verified modalities below, then synthesize for clinician approval.
        </span>
      </div>

      {/* ================================================
          1. VOICE INTAKE
      ================================================= */}

      {activeModality === "voice" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-neutral-300 bg-white p-5 lg:col-span-5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-black">
                Live Mic or Audio Upload
              </h3>

              <button
                type="button"
                disabled={voiceLoading}
                onClick={() => void handleLoadSampleAudio()}
                className="inline-flex items-center gap-1 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Sample Audio
              </button>
            </div>

            <LiveVoiceRecorder
              currentText={voiceTranscript}
              onTextChange={(next) => {
                setVoiceTranscript(next);
                setVoiceVerified(false);
              }}
              segments={voiceSegments}
              onSegmentsChange={(nextSegs) => {
                setVoiceSegments(nextSegs);
                setVoiceVerified(false);
              }}
              onDetectedLanguage={(lang) => setVoiceDetectedLang(lang)}
              onListeningStateChange={(active) => setVoiceRecordingBusy(active)}
              voiceLanguage={voiceLanguage}
              voiceTask={voiceTask}
              onLanguageModeChange={(lang, task) => {
                setVoiceLanguage(lang);
                setVoiceTask(task);
              }}
              staffName={staffName}
              disabled={voiceLoading || synthesizing}
              label="Capture Patient Speech"
            />

            <MediaDropzone
              file={voiceFile}
              onFileSelect={(file) => {
                setVoiceFile(file);
                if (file) void handleTranscribeFile(file);
              }}
              accept=".wav,.mp3,.m4a,.ogg,.webm,audio/*"
              mediaType="audio"
              maxSizeLabel="15 MB"
            />
          </div>

          <div className="space-y-4 lg:col-span-7">
            {voiceLoading ? (
              <LoadingPanel message="Transcribing and translating audio via Gemini / Whisper..." />
            ) : (
              <DualTranscriptPanel
                englishTranscript={voiceTranscript}
                onEnglishTranscriptChange={(next) => {
                  setVoiceTranscript(next);
                  setVoiceVerified(false);
                }}
                segments={voiceSegments}
                onSegmentsChange={(nextSegs) => {
                  setVoiceSegments(nextSegs);
                  setVoiceVerified(false);
                }}
                detectedLanguage={voiceDetectedLang}
                disabled={voiceRecordingBusy || voiceLoading}
                doctorActions={
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <button
                      type="button"
                      disabled={!voiceTranscript.trim() || voiceVerified}
                      onClick={() => setVoiceVerified(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-neutral-400 bg-white px-3.5 py-2 text-xs font-semibold text-black hover:bg-neutral-100 disabled:opacity-40"
                    >
                      <ShieldCheck className="h-4 w-4 text-blue-700" />
                      {voiceVerified
                        ? "Transcript Verified"
                        : "Lock Verified Text (Add Image/Video)"}
                    </button>

                    <button
                      type="button"
                      disabled={!voiceTranscript.trim() || synthesizing}
                      onClick={() => void runTriageSynthesis(true)}
                      className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                    >
                      <Activity className="h-4 w-4" />
                      {synthesizing ? "Synthesizing..." : "Verify & Analyze"}
                    </button>
                  </div>
                }
              />
            )}
          </div>
        </div>
      )}

      {/* ================================================
          2. UNIFIED IMAGE & CLINICAL DOCUMENT INTAKE
      ================================================= */}

      {activeModality === "image" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT: MULTI-FILE DRAG-DROP / PASTE & LARGE PREVIEW */}

          <div
            onDragOver={(event) => {
              event.preventDefault();
              setIsDraggingOver(true);
            }}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setIsDraggingOver(false);
              }
            }}
            onDrop={(event) => {
              event.preventDefault();
              setIsDraggingOver(false);
              const droppedFiles = Array.from(event.dataTransfer.files);
              addFilesToQueue(droppedFiles);
            }}
            className="flex flex-col space-y-4 rounded-xl border border-neutral-300 bg-white p-5 lg:col-span-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-black">
                  Image & Clinical Document Analysis
                </h3>
                <p className="mt-1 text-xs text-neutral-600">
                  Upload, drag & drop, or paste (Ctrl+V) multiple reports or injury photos.
                </p>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={anyUploadLoading}
                  onClick={() =>
                    void handleLoadSampleImage("critical_laceration")
                  }
                  className="rounded border border-red-300 bg-red-50 px-2 py-1 text-[11px] font-semibold text-red-900 hover:bg-red-100 disabled:opacity-50"
                >
                  Sample Critical
                </button>

                <button
                  type="button"
                  disabled={anyUploadLoading}
                  onClick={() =>
                    void handleLoadSampleImage("moderate_sprain")
                  }
                  className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-[11px] font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50"
                >
                  Sample Moderate
                </button>
              </div>
            </div>

            {/* HIDDEN MULTI-FILE INPUT */}
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.webp,.pdf,.docx,image/jpeg,image/png,image/webp,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              onChange={(event) => {
                const selectedFiles = Array.from(event.target.files ?? []);
                addFilesToQueue(selectedFiles);
                event.target.value = "";
              }}
              className="hidden"
            />

            {/* MULTI-FILE TABS BAR WITH STATUS BADGES */}
            {uploadItems.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {uploadItems.map((item, idx) => {
                  const isSelected = selectedUploadItem?.id === item.id;

                  let statusLabel = "Pending";
                  let statusBadgeClass =
                    "bg-neutral-200 text-neutral-700";
                  if (item.loading) {
                    statusLabel = "Analyzing";
                    statusBadgeClass = "bg-blue-100 text-blue-800";
                  } else if (item.error) {
                    statusLabel = "Error";
                    statusBadgeClass = "bg-red-100 text-red-800";
                  } else if (item.verified) {
                    statusLabel = "Verified";
                    statusBadgeClass = "bg-emerald-100 text-emerald-800";
                  } else if (item.result) {
                    statusLabel = "Needs Verify";
                    statusBadgeClass = "bg-amber-100 text-amber-900";
                  }

                  return (
                    <div
                      key={item.id}
                      className={`inline-flex max-w-[235px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${
                        isSelected
                          ? "border-blue-700 bg-blue-50 text-blue-950"
                          : "border-neutral-300 bg-white text-neutral-700 hover:bg-neutral-50"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedUploadId(item.id)}
                        className="flex min-w-0 items-center gap-1.5 truncate text-left"
                      >
                        <span className="shrink-0 font-mono text-[10px] text-neutral-500">
                          #{idx + 1}
                        </span>
                        <span className="truncate">{item.file.name}</span>

                        <span
                          className={`inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold ${statusBadgeClass}`}
                        >
                          {item.loading ? (
                            <Loader2 className="h-2.5 w-2.5 animate-spin" />
                          ) : item.verified ? (
                            <CheckCircle2 className="h-2.5 w-2.5" />
                          ) : (
                            <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          )}
                          {statusLabel}
                        </span>
                      </button>

                      <button
                        type="button"
                        disabled={item.loading}
                        onClick={() => handleRemoveUploadItem(item.id)}
                        title="Remove file"
                        className="shrink-0 text-neutral-400 hover:text-red-700 disabled:opacity-40"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-blue-400 bg-blue-50/60 px-2.5 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add File
                </button>
              </div>
            )}

            {/* DROPZONE OR LARGE IN-PLACE PREVIEW */}
            {!selectedUploadItem ? (
              <div
                onClick={() => fileInputRef.current?.click()}
                className={`cursor-pointer rounded-xl border-2 border-dashed p-7 text-center transition ${
                  isDraggingOver
                    ? "border-blue-700 bg-blue-50"
                    : "border-neutral-300 bg-neutral-50 hover:border-blue-500"
                }`}
              >
                <Upload className="mx-auto h-8 w-8 text-blue-700" />

                <p className="mt-2 text-sm font-semibold text-black">
                  {isDraggingOver
                    ? "Drop files here to attach"
                    : "Drag & drop, paste (Ctrl+V), or click to upload"}
                </p>

                <p className="mt-1 text-xs text-neutral-600">
                  Supports multiple files: JPG, JPEG, PNG, WEBP, PDF, DOCX
                </p>

                <p className="mt-1 text-xs text-neutral-500">
                  Maximum file size: 10 MB per file
                </p>

                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={(event) => {
                      event.stopPropagation();
                      fileInputRef.current?.click();
                    }}
                    className="inline-flex items-center justify-center rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                  >
                    Choose Files
                  </button>

                  <span className="inline-flex items-center gap-1 rounded-lg border border-neutral-300 bg-white px-2.5 py-2 text-[11px] font-medium text-neutral-600">
                    <ClipboardPaste className="h-3.5 w-3.5 text-blue-700" />
                    Ctrl + V Ready
                  </span>
                </div>
              </div>
            ) : (
              <div
                className={`flex flex-1 flex-col space-y-3 rounded-xl border-2 border-dashed p-3.5 transition ${
                  isDraggingOver
                    ? "border-blue-700 bg-blue-50"
                    : "border-blue-300 bg-neutral-50"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    {selectedUploadItem.isImage ? (
                      <FileImage className="h-5 w-5 shrink-0 text-blue-700" />
                    ) : (
                      <FileText className="h-5 w-5 shrink-0 text-blue-700" />
                    )}

                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-black">
                        {selectedUploadItem.file.name}
                      </p>
                      <p className="text-[11px] text-neutral-500">
                        {(
                          selectedUploadItem.file.size /
                          (1024 * 1024)
                        ).toFixed(2)}{" "}
                        MB
                        {selectedUploadItem.dimensionsLabel
                          ? ` · ${selectedUploadItem.dimensionsLabel}`
                          : ""}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5">
                    {(selectedUploadItem.isImage ||
                      selectedUploadItem.isPdf) &&
                      selectedUploadItem.previewUrl && (
                        <button
                          type="button"
                          onClick={openFullPreview}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-neutral-800 hover:text-blue-700 hover:underline"
                        >
                          <Maximize2 className="h-3.5 w-3.5" />
                          Zoom
                        </button>
                      )}

                    <button
                      type="button"
                      disabled={selectedUploadItem.loading}
                      onClick={() => fileInputRef.current?.click()}
                      className="text-xs font-semibold text-blue-700 hover:underline disabled:opacity-50"
                    >
                      + Add More
                    </button>

                    <button
                      type="button"
                      disabled={selectedUploadItem.loading}
                      onClick={() =>
                        handleRemoveUploadItem(selectedUploadItem.id)
                      }
                      className="text-xs font-semibold text-red-700 hover:underline disabled:opacity-50"
                    >
                      Remove
                    </button>
                  </div>
                </div>

                {/* LOW-RESOLUTION / BLUR READABILITY WARNING */}
                {selectedUploadItem.isLowRes && (
                  <div className="flex items-start gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
                    <span>
                      Low-resolution image ({selectedUploadItem.dimensionsLabel}).
                      Please inspect zoomed text and verify extracted dosages carefully.
                    </span>
                  </div>
                )}

                {selectedUploadItem.isImage &&
                  selectedUploadItem.previewUrl && (
                    <button
                      type="button"
                      onClick={openFullPreview}
                      title="Click to zoom, rotate, and inspect full image"
                      className="group relative flex min-h-[360px] w-full flex-1 cursor-zoom-in items-center justify-center overflow-hidden rounded-lg border border-neutral-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      <img
                        src={selectedUploadItem.previewUrl}
                        alt={selectedUploadItem.file.name}
                        className="max-h-[440px] w-full object-contain bg-neutral-900/5 transition group-hover:opacity-95"
                      />
                      <span className="absolute bottom-2.5 right-2.5 inline-flex items-center gap-1 rounded-md bg-black/75 px-2.5 py-1 text-[11px] font-semibold text-white shadow-sm transition group-hover:bg-blue-700">
                        <ZoomIn className="h-3.5 w-3.5" />
                        Click to Zoom & Rotate
                      </span>
                    </button>
                  )}

                {selectedUploadItem.isPdf &&
                  selectedUploadItem.previewUrl && (
                    <div className="flex flex-1 flex-col space-y-1.5">
                      <div className="min-h-[380px] flex-1 overflow-hidden rounded-lg border border-neutral-300 bg-white">
                        <iframe
                          src={`${selectedUploadItem.previewUrl}#toolbar=0&navpanes=0`}
                          title={selectedUploadItem.file.name}
                          className="h-[440px] w-full"
                        />
                      </div>
                      <div className="flex items-center justify-between">
                        <button
                          type="button"
                          onClick={openFullPreview}
                          className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:underline"
                        >
                          <Maximize2 className="h-3 w-3" />
                          Expand PDF View
                        </button>

                        <a
                          href={selectedUploadItem.previewUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-[11px] font-semibold text-neutral-700 hover:text-blue-700 hover:underline"
                        >
                          Open in New Tab
                        </a>
                      </div>
                    </div>
                  )}

                {!selectedUploadItem.isImage &&
                  !selectedUploadItem.isPdf && (
                    <div className="flex items-center gap-2 rounded-lg border border-neutral-200 bg-white px-3 py-4 text-xs text-neutral-700">
                      <FileText className="h-4 w-4 shrink-0 text-blue-700" />
                      <span>
                        Word document ready for clinical text extraction.
                      </span>
                    </div>
                  )}
              </div>
            )}

            {/* ANALYZE ALL / ANALYZE UPLOAD BUTTON */}

            <button
              type="button"
              disabled={uploadItems.length === 0 || anyUploadLoading}
              onClick={() => void handleAnalyzePendingUploads()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              {anyUploadLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              {anyUploadLoading
                ? loadingUploadCount > 1
                  ? `Analyzing ${loadingUploadCount} Files...`
                  : "Analyzing Upload..."
                : pendingUploadCount > 1
                  ? `Analyze All (${pendingUploadCount} Pending)`
                  : pendingUploadCount === 1
                    ? "Analyze Upload"
                    : uploadItems.length > 0
                      ? "Re-analyze Selected File"
                      : "Analyze Upload"}
            </button>

            <p className="text-[11px] leading-relaxed text-amber-800">
              AI-extracted medical information is a draft. A qualified
              clinician or pharmacist must verify all findings,
              medicines, and instructions.
            </p>
          </div>

          {/* RIGHT: AI RESULT & HITL VERIFICATION */}

          <div className="rounded-xl border border-neutral-300 bg-white p-5 lg:col-span-7">
            {!selectedUploadItem ? (
              <div className="flex h-full min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 p-8 text-center">
                <Sparkles className="h-9 w-9 text-blue-700" />

                <h3 className="mt-3 text-sm font-bold text-black">
                  AI Analysis Result
                </h3>

                <p className="mt-2 max-w-sm text-xs leading-relaxed text-neutral-600">
                  Upload, drag & drop, or paste an image or clinical document. AI will
                  automatically identify the content type and display
                  the analysis here.
                </p>
              </div>
            ) : selectedUploadItem.loading ? (
              <LoadingPanel
                message={`AI is identifying and analyzing "${selectedUploadItem.file.name}"...`}
              />
            ) : selectedUploadItem.error ? (
              <div className="space-y-3">
                <ErrorBanner
                  error={selectedUploadItem.error}
                  onDismiss={() =>
                    setUploadItems((prev) =>
                      prev.map((item) =>
                        item.id === selectedUploadItem.id
                          ? { ...item, error: "" }
                          : item
                      )
                    )
                  }
                />
                <button
                  type="button"
                  onClick={() => void analyzeSingleItem(selectedUploadItem)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <RotateCw className="h-3.5 w-3.5" />
                  Retry Analysis
                </button>
              </div>
            ) : !selectedUploadItem.result ? (
              <div className="flex h-full min-h-[300px] flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 p-8 text-center">
                <Sparkles className="h-9 w-9 text-blue-700" />

                <h3 className="mt-3 text-sm font-bold text-black">
                  Ready to Analyze: {selectedUploadItem.file.name}
                </h3>

                <p className="mt-2 max-w-sm text-xs leading-relaxed text-neutral-600">
                  Click{" "}
                  <span className="font-semibold text-black">
                    {pendingUploadCount > 1
                      ? `Analyze All (${pendingUploadCount} Pending)`
                      : "Analyze Upload"}
                  </span>{" "}
                  on the left to classify and extract clinical findings.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* DETECTION TYPE HEADER */}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-black">
                      AI Detection Result
                    </h3>
                    <p className="text-[11px] text-neutral-500">
                      File: {selectedUploadItem.file.name}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-lg border px-3 py-1 text-xs font-bold ${
                        selectedUploadItem.result.detected_type ===
                        "INJURY_PHOTO"
                          ? "border-blue-300 bg-blue-50 text-blue-900"
                          : selectedUploadItem.result.detected_type ===
                              "CLINICAL_DOCUMENT"
                            ? "border-amber-300 bg-amber-50 text-amber-900"
                            : "border-neutral-300 bg-neutral-100 text-neutral-800"
                      }`}
                    >
                      {selectedUploadItem.result.detected_type ===
                      "INJURY_PHOTO"
                        ? "Injury Photo"
                        : selectedUploadItem.result.detected_type ===
                            "CLINICAL_DOCUMENT"
                          ? "Clinical Document"
                          : "Unclassified"}
                    </span>

                    <ConfidencePill
                      confidence={
                        selectedUploadItem.result.classification_confidence
                      }
                    />
                  </div>
                </div>

                {/* CLASSIFICATION REASONING */}

                <div className="rounded-lg bg-neutral-50 p-3">
                  <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-600">
                    AI Classification Reasoning
                  </p>

                  <p className="mt-1 text-sm leading-relaxed text-black">
                    {selectedUploadItem.result.classification_reasoning ||
                      "No classification reasoning available."}
                  </p>
                </div>

                {/* INJURY PHOTO RESULT */}

                {selectedUploadItem.result.detected_type === "INJURY_PHOTO" &&
                  selectedUploadItem.result.image_result && (
                    <div className="space-y-4 border-t border-neutral-200 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h4 className="text-sm font-bold text-black">
                          Injury Analysis
                        </h4>

                        <VisualSeverityBadge
                          severity={
                            selectedUploadItem.result.image_result
                              .visual_severity
                          }
                        />
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900">
                          {
                            selectedUploadItem.result.image_result
                              .suggested_department
                          }
                        </span>

                        <ConfidencePill
                          confidence={
                            selectedUploadItem.result.image_result.confidence
                          }
                        />
                      </div>

                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                          Finding Summary
                        </h4>

                        <p className="mt-1 text-sm leading-relaxed text-black">
                          {
                            selectedUploadItem.result.image_result
                              .finding_summary
                          }
                        </p>
                      </div>

                      {selectedUploadItem.result.image_result
                        .detected_conditions.length > 0 && (
                        <div>
                          <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                            Detected Conditions
                          </h4>

                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {selectedUploadItem.result.image_result.detected_conditions.map(
                              (condition: string) => (
                                <span
                                  key={condition}
                                  className="rounded-lg border border-neutral-300 bg-neutral-50 px-2.5 py-1 text-xs text-black"
                                >
                                  {condition}
                                </span>
                              )
                            )}
                          </div>
                        </div>
                      )}

                      {selectedUploadItem.result.image_result.evidence_ref && (
                        <p className="font-mono text-[11px] text-neutral-600">
                          Evidence Ref:{" "}
                          {
                            selectedUploadItem.result.image_result
                              .evidence_ref
                          }
                        </p>
                      )}
                    </div>
                  )}

                {/* CLINICAL DOCUMENT RESULT (HITL GATE + FULL DEMOGRAPHIC SYNC) */}

                {selectedUploadItem.result.detected_type ===
                  "CLINICAL_DOCUMENT" &&
                  selectedUploadItem.result.document_result && (
                    <div className="space-y-4 border-t border-neutral-200 pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <h4 className="text-sm font-bold text-black">
                            Clinical Document Analysis
                          </h4>

                          <p className="mt-0.5 text-xs text-neutral-600">
                            Type:{" "}
                            {
                              selectedUploadItem.result.document_result
                                .document_type
                            }
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {(selectedUploadItem.result.document_result
                            .patient_name ||
                            selectedUploadItem.extractedAge ||
                            selectedUploadItem.extractedSex) && (
                            <button
                              type="button"
                              onClick={() =>
                                handleApplyDemographicsFromItem(
                                  selectedUploadItem
                                )
                              }
                              title="Apply Name, Age, and Sex to Patient Intake Demographics above"
                              className="inline-flex items-center gap-1.5 rounded-full border border-blue-300 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100"
                            >
                              <UserCheck className="h-3.5 w-3.5" />
                              Apply to Demographics
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() =>
                              toggleDocumentVerified(selectedUploadItem.id)
                            }
                            className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                              selectedUploadItem.verified
                                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                                : "border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100"
                            }`}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" />
                            {selectedUploadItem.verified
                              ? "Verified by Staff"
                              : "Mark Document Verified"}
                          </button>
                        </div>
                      </div>

                      {/* PATIENT NAME, AGE, SEX & DOCUMENT DATE */}
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <div className="rounded-lg bg-neutral-50 p-3 sm:col-span-2">
                          <label className="block text-[11px] font-semibold uppercase text-neutral-500">
                            Patient Name
                          </label>

                          <input
                            type="text"
                            value={
                              selectedUploadItem.result.document_result
                                .patient_name ?? ""
                            }
                            placeholder="Not identified"
                            onChange={(event) =>
                              updateDocumentField(
                                selectedUploadItem.id,
                                "patient_name",
                                event.target.value
                              )
                            }
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-black focus:border-blue-700 focus:outline-none"
                          />
                        </div>

                        <div className="rounded-lg bg-neutral-50 p-3">
                          <label className="block text-[11px] font-semibold uppercase text-neutral-500">
                            Age
                          </label>

                          <input
                            type="number"
                            min={0}
                            max={120}
                            value={selectedUploadItem.extractedAge}
                            placeholder="N/A"
                            onChange={(event) =>
                              updateExtractedDemographicField(
                                selectedUploadItem.id,
                                "extractedAge",
                                event.target.value
                              )
                            }
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-black focus:border-blue-700 focus:outline-none"
                          />
                        </div>

                        <div className="rounded-lg bg-neutral-50 p-3">
                          <label className="block text-[11px] font-semibold uppercase text-neutral-500">
                            Sex
                          </label>

                          <select
                            value={selectedUploadItem.extractedSex}
                            onChange={(event) =>
                              updateExtractedDemographicField(
                                selectedUploadItem.id,
                                "extractedSex",
                                event.target.value
                              )
                            }
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-black focus:border-blue-700 focus:outline-none"
                          >
                            <option value="">Not detected</option>
                            <option value="M">M</option>
                            <option value="F">F</option>
                            <option value="Other">Other</option>
                          </select>
                        </div>

                        <div className="rounded-lg bg-neutral-50 p-3 sm:col-span-2 lg:col-span-4">
                          <label className="block text-[11px] font-semibold uppercase text-neutral-500">
                            Document Date
                          </label>

                          <input
                            type="text"
                            value={
                              selectedUploadItem.result.document_result
                                .document_date ?? ""
                            }
                            placeholder="Not identified"
                            onChange={(event) =>
                              updateDocumentField(
                                selectedUploadItem.id,
                                "document_date",
                                event.target.value
                              )
                            }
                            className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-2.5 py-1.5 text-sm text-black focus:border-blue-700 focus:outline-none"
                          />
                        </div>
                      </div>

                      {/* SUMMARY (FULL HEIGHT, NO SCROLLBAR) */}
                      <div>
                        <label className="block text-xs font-bold uppercase tracking-wide text-neutral-600">
                          Summary
                        </label>

                        <AutoResizeTextarea
                          value={
                            selectedUploadItem.result.document_result
                              .summary ?? ""
                          }
                          onChange={(nextValue) =>
                            updateDocumentField(
                              selectedUploadItem.id,
                              "summary",
                              nextValue
                            )
                          }
                          className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm leading-relaxed text-black focus:border-blue-700 focus:outline-none"
                        />
                      </div>

                      {/* MEDICINES (+ ADD MEDICINE & DELETE ROW) */}
                      {(selectedUploadItem.result.document_result.medicines
                        .length > 0 ||
                        selectedUploadItem.result.document_result
                          .document_type === "PRESCRIPTION") && (
                        <div className="space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                              Extracted Medicines
                            </h4>

                            <button
                              type="button"
                              onClick={() =>
                                handleAddMedicineRow(selectedUploadItem.id)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Add Medicine
                            </button>
                          </div>

                          {selectedUploadItem.result.document_result.medicines.map(
                            (medicine, index) => (
                              <div
                                key={index}
                                className="space-y-2 rounded-lg border border-neutral-200 bg-neutral-50/60 p-3"
                              >
                                <div className="flex items-end gap-2">
                                  <div className="flex-1">
                                    <label className="text-[10px] font-semibold uppercase text-neutral-500">
                                      Medicine Name
                                    </label>
                                    <input
                                      type="text"
                                      value={medicine.medicine_name ?? ""}
                                      placeholder="Enter medicine name"
                                      onChange={(event) =>
                                        updateMedicineField(
                                          selectedUploadItem.id,
                                          index,
                                          "medicine_name",
                                          event.target.value
                                        )
                                      }
                                      className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-2.5 py-1 text-sm font-bold text-black focus:border-blue-700 focus:outline-none"
                                    />
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleDeleteMedicineRow(
                                        selectedUploadItem.id,
                                        index
                                      )
                                    }
                                    title="Delete medicine row"
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md border border-neutral-300 bg-white text-neutral-500 hover:border-red-300 hover:bg-red-50 hover:text-red-700"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>

                                <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                                  {(
                                    [
                                      ["strength", "Strength"],
                                      ["dosage", "Dosage"],
                                      ["frequency", "Frequency"],
                                      ["route", "Route"],
                                      ["food_instruction", "Food"],
                                      ["duration", "Duration"],
                                    ] as const
                                  ).map(([fieldKey, labelText]) => (
                                    <div key={fieldKey}>
                                      <label className="text-[10px] font-semibold uppercase text-neutral-500">
                                        {labelText}
                                      </label>
                                      <input
                                        type="text"
                                        value={medicine[fieldKey] ?? ""}
                                        placeholder="Not specified"
                                        onChange={(event) =>
                                          updateMedicineField(
                                            selectedUploadItem.id,
                                            index,
                                            fieldKey,
                                            event.target.value
                                          )
                                        }
                                        className="mt-0.5 w-full rounded border border-neutral-300 bg-white px-2 py-1 text-xs text-black focus:border-blue-700 focus:outline-none"
                                      />
                                    </div>
                                  ))}
                                </div>

                                {medicine.additional_instructions && (
                                  <p className="text-xs text-neutral-700">
                                    Instructions:{" "}
                                    {medicine.additional_instructions}
                                  </p>
                                )}

                                {medicine.unclear_fields.length > 0 && (
                                  <p className="text-xs font-medium text-amber-800">
                                    Needs checking:{" "}
                                    {medicine.unclear_fields.join(", ")}
                                  </p>
                                )}
                              </div>
                            )
                          )}
                        </div>
                      )}

                      {/* FINDINGS (+ ADD FINDING, ABNORMAL HIGHLIGHTING & DELETE ROW) */}
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                            Findings
                          </h4>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                handleAddMedicineRow(selectedUploadItem.id)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-neutral-300 bg-neutral-50 px-2 py-1 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-100"
                            >
                              <Plus className="h-3 w-3" />
                              Add Medicine
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                handleAddFindingRow(selectedUploadItem.id)
                              }
                              className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                            >
                              <Plus className="h-3.5 w-3.5" />
                              Add Finding
                            </button>
                          </div>
                        </div>

                        {selectedUploadItem.result.document_result.findings.map(
                          (finding, index) => {
                            const abnormalFlag =
                              isAbnormalLabFinding(finding);
                            const isHigh = abnormalFlag === "HIGH";

                            return (
                              <div
                                key={index}
                                className={`flex items-center gap-2 rounded-lg border px-2.5 py-1 transition ${
                                  abnormalFlag
                                    ? isHigh
                                      ? "border-red-300 bg-red-50/70"
                                      : "border-amber-300 bg-amber-50/70"
                                    : "border-neutral-300 bg-white"
                                }`}
                              >
                                <input
                                  type="text"
                                  value={finding}
                                  placeholder="Enter clinical finding or lab parameter"
                                  onChange={(event) =>
                                    updateFindingText(
                                      selectedUploadItem.id,
                                      index,
                                      event.target.value
                                    )
                                  }
                                  className="min-w-0 flex-1 bg-transparent py-1 text-sm text-black focus:outline-none"
                                />

                                {abnormalFlag && (
                                  <span
                                    className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                                      isHigh
                                        ? "bg-red-100 text-red-900"
                                        : "bg-amber-100 text-amber-900"
                                    }`}
                                  >
                                    <AlertTriangle className="h-3 w-3" />
                                    Abnormal
                                  </span>
                                )}

                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDeleteFindingRow(
                                      selectedUploadItem.id,
                                      index
                                    )
                                  }
                                  title="Delete finding row"
                                  className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-neutral-400 hover:bg-red-100/70 hover:text-red-700"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            );
                          }
                        )}
                      </div>

                      {selectedUploadItem.result.document_result.unclear_fields
                        .length > 0 && (
                        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3">
                          <p className="text-xs font-bold text-amber-900">
                            Fields flagged for manual review
                          </p>

                          <p className="mt-1 text-xs text-amber-900">
                            {selectedUploadItem.result.document_result.unclear_fields.join(
                              ", "
                            )}
                          </p>
                        </div>
                      )}

                      <p className="text-[11px] text-neutral-500">
                        Overall extraction confidence:{" "}
                        {Math.round(
                          selectedUploadItem.result.document_result
                            .overall_confidence * 100
                        )}
                        %. This is not a diagnosis or prescription.
                      </p>
                    </div>
                  )}

                {/* UNCLASSIFIED RESULT */}

                {selectedUploadItem.result.detected_type ===
                  "UNCLASSIFIED" && (
                  <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                    AI could not confidently identify this file.
                    Please upload a clearer file or use manual review.
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================
          3. VIDEO DISTRESS MONITOR
      ================================================= */}

      {activeModality === "video" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="space-y-4 rounded-xl border border-neutral-300 bg-white p-5 lg:col-span-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-black">
                OpenCV Distress Capture
              </h3>

              {!webcamActive ? (
                <button
                  type="button"
                  disabled={videoLoading}
                  onClick={() => void handleStartWebcam5s()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-50"
                >
                  <Camera className="h-3.5 w-3.5" />
                  5s Webcam Capture
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopWebcamHardware}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-black px-2.5 py-1 text-xs font-semibold text-white"
                >
                  <Square className="h-3 w-3 fill-current" />
                  Cancel ({webcamCountdown}s)
                </button>
              )}
            </div>

            {webcamActive && (
              <div className="overflow-hidden rounded-xl border border-blue-300 bg-black">
                <video
                  ref={webcamVideoRef}
                  muted
                  playsInline
                  className="h-44 w-full object-cover"
                />

                <div className="bg-blue-700 px-3 py-1 text-center font-mono text-xs font-semibold text-white">
                  Recording 5s distress window: {webcamCountdown}s remaining
                </div>
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-neutral-700">
                Camera Zone
              </label>

              <select
                value={zoneLabel}
                onChange={(event) =>
                  setZoneLabel(event.target.value)
                }
                className="mt-1 w-full rounded-lg border border-neutral-300 bg-white px-3 py-2 text-sm text-black focus:border-blue-700 focus:outline-none"
              >
                <option value="ED Waiting Bay">ED Waiting Bay</option>
                <option value="Corridor Cam 2">Corridor Cam 2</option>
                <option value="Triage Entrance">Triage Entrance</option>
              </select>
            </div>

            <MediaDropzone
              file={videoFile}
              onFileSelect={(file) => {
                setVideoFile(file);
                setVideoResult(null);
              }}
              accept=".mp4,.webm,.mov,video/*"
              mediaType="video"
              maxSizeLabel="30 MB"
            />

            <button
              type="button"
              disabled={!videoFile || videoLoading}
              onClick={() => void handleAnalyzeVideo()}
              className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Video className="h-4 w-4" />
              {videoLoading
                ? "Running OpenCV Heuristics..."
                : "Analyze Clip for Fall / Immobility"}
            </button>
          </div>

          <div className="rounded-xl border border-neutral-300 bg-white p-5 lg:col-span-7">
            {videoLoading ? (
              <LoadingPanel message="Running 3 FPS OpenCV bounding-box & optical-flow heuristics..." />
            ) : !videoResult ? (
              <div className="flex h-full min-h-[240px] flex-col items-center justify-center rounded-xl border border-dashed border-neutral-300 p-8 text-center text-sm text-neutral-600">
                Upload an .mp4/.webm clip or record 5s from webcam to detect fall collapse or 5-second immobility.
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <VisualSeverityBadge
                      severity={videoResult.max_severity}
                    />

                    <span className="font-mono text-xs text-neutral-700">
                      {videoResult.frames_analyzed} frames @{" "}
                      {videoResult.fps_sampled} FPS (
                      {videoResult.duration_sec}s)
                    </span>
                  </div>
                </div>

                <p className="text-sm text-black">
                  {videoResult.summary}
                </p>

                {videoResult.events.length === 0 ? (
                  <div className="rounded-xl border border-emerald-300 bg-emerald-50 p-3 text-xs font-medium text-emerald-900">
                    No collapse or prolonged immobility events flagged in sampled frames.
                  </div>
                ) : (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wide text-neutral-600">
                      Timestamped Distress Events
                    </h4>

                    {videoResult.events.map((event, index) => (
                      <div
                        key={`${event.event_type}-${index}`}
                        className="space-y-1 rounded-xl border border-neutral-300 bg-neutral-50 p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-mono font-bold text-black">
                            <Clock className="h-3.5 w-3.5 text-blue-700" />
                            {event.timestamp} · {event.event_type}
                          </span>

                          <ConfidencePill
                            confidence={event.confidence}
                          />
                        </div>

                        <p className="text-neutral-800">
                          {event.description}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================
          PERSISTENT COMPOSITE SYNTHESIS ACTION STRIP
      ================================================= */}

      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-neutral-300 bg-white px-5 py-4">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-bold text-black">
            Attached Inputs:
          </span>

          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              voiceVerified
                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                : voiceTranscript.trim()
                  ? "border-amber-400 bg-amber-50 text-amber-900"
                  : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Voice:{" "}
            {voiceVerified
              ? "Verified"
              : voiceTranscript.trim()
                ? "Needs Verify"
                : "None"}
          </span>

          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              analyzedUploadCount > 0
                ? "border-blue-300 bg-blue-50 text-blue-900"
                : uploadItems.length > 0
                  ? "border-amber-400 bg-amber-50 text-amber-900"
                  : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Uploads:{" "}
            {analyzedUploadCount > 0
              ? `${analyzedUploadCount} of ${uploadItems.length} Analyzed`
              : uploadItems.length > 0
                ? `${uploadItems.length} Pending`
                : "None"}
          </span>

          <span
            className={`rounded-full border px-2.5 py-0.5 font-semibold ${
              videoResult
                ? "border-blue-300 bg-blue-50 text-blue-900"
                : "border-neutral-300 bg-neutral-100 text-neutral-600"
            }`}
          >
            Video:{" "}
            {videoResult
              ? `${videoResult.events.length} events`
              : "None"}
          </span>
        </div>

        <button
          type="button"
          disabled={
            synthesizing ||
            (!voiceTranscript.trim() &&
              !hasAnalyzedUpload &&
              !videoResult)
          }
          onClick={() => void runTriageSynthesis(false)}
          className="inline-flex items-center gap-2 rounded-lg bg-black px-5 py-2.5 text-sm font-semibold text-white hover:bg-neutral-800 disabled:opacity-40"
        >
          <Activity className="h-4 w-4" />
          {synthesizing
            ? "Running RAG Synthesis..."
            : "Synthesize & Open HITL Review"}
        </button>
      </section>

      {/* ================================================
          FULL-SCREEN LIGHTBOX PREVIEW, ZOOM & ROTATE MODAL
      ================================================= */}

      {previewModalOpen &&
        selectedUploadItem &&
        selectedUploadItem.previewUrl && (
          <div
            onClick={() => setPreviewModalOpen(false)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-xs"
          >
            <div
              onClick={(event) => event.stopPropagation()}
              className="flex h-[90vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-neutral-700 bg-neutral-900 shadow-2xl"
            >
              {/* MODAL TOP BAR */}
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 bg-neutral-950 px-4 py-3 text-white">
                <div className="flex min-w-0 items-center gap-2">
                  {selectedUploadItem.isImage ? (
                    <FileImage className="h-4 w-4 shrink-0 text-blue-400" />
                  ) : (
                    <FileText className="h-4 w-4 shrink-0 text-blue-400" />
                  )}
                  <span className="truncate text-xs font-semibold sm:text-sm">
                    {selectedUploadItem.file.name}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {selectedUploadItem.isImage && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setPreviewRotation((r) => (r - 90 + 360) % 360)
                        }
                        title="Rotate 90° Left"
                        className="rounded-lg border border-neutral-700 bg-neutral-800 p-1.5 text-white hover:bg-neutral-700"
                      >
                        <RotateCcw className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          setPreviewRotation((r) => (r + 90) % 360)
                        }
                        title="Rotate 90° Right"
                        className="rounded-lg border border-neutral-700 bg-neutral-800 p-1.5 text-white hover:bg-neutral-700"
                      >
                        <RotateCw className="h-4 w-4" />
                      </button>

                      <span className="mx-1 h-4 w-px bg-neutral-700" />

                      <button
                        type="button"
                        disabled={previewZoom <= 0.5}
                        onClick={() =>
                          setPreviewZoom((z) =>
                            Math.max(0.5, Number((z - 0.25).toFixed(2)))
                          )
                        }
                        title="Zoom Out"
                        className="rounded-lg border border-neutral-700 bg-neutral-800 p-1.5 text-white hover:bg-neutral-700 disabled:opacity-40"
                      >
                        <ZoomOut className="h-4 w-4" />
                      </button>

                      <span className="min-w-[3.25rem] text-center font-mono text-xs font-semibold text-neutral-200">
                        {Math.round(previewZoom * 100)}%
                      </span>

                      <button
                        type="button"
                        disabled={previewZoom >= 3}
                        onClick={() =>
                          setPreviewZoom((z) =>
                            Math.min(3, Number((z + 0.25).toFixed(2)))
                          )
                        }
                        title="Zoom In"
                        className="rounded-lg border border-neutral-700 bg-neutral-800 p-1.5 text-white hover:bg-neutral-700 disabled:opacity-40"
                      >
                        <ZoomIn className="h-4 w-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setPreviewZoom(1);
                          setPreviewRotation(0);
                        }}
                        title="Reset Zoom & Rotation"
                        className="rounded-lg border border-neutral-700 bg-neutral-800 px-2 py-1 text-[11px] font-semibold text-neutral-200 hover:bg-neutral-700"
                      >
                        Reset
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => setPreviewModalOpen(false)}
                    title="Close Preview"
                    className="ml-2 inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                  >
                    <X className="h-4 w-4" />
                    Close
                  </button>
                </div>
              </div>

              {/* MODAL CONTENT */}
              <div className="flex-1 overflow-auto bg-neutral-900 p-4">
                {selectedUploadItem.isImage ? (
                  <div className="flex min-h-full min-w-full items-center justify-center p-6">
                    <img
                      src={selectedUploadItem.previewUrl}
                      alt={selectedUploadItem.file.name}
                      onClick={() =>
                        setPreviewZoom((z) => (z === 1 ? 1.75 : 1))
                      }
                      style={{
                        transform: `rotate(${previewRotation}deg)`,
                        width: `${previewZoom * 100}%`,
                        maxWidth: previewZoom === 1 ? "100%" : "none",
                        maxHeight: previewZoom === 1 ? "74vh" : "none",
                      }}
                      title="Click image to toggle zoom"
                      className="cursor-zoom-in rounded-lg object-contain shadow-lg transition-all duration-150"
                    />
                  </div>
                ) : (
                  <iframe
                    src={selectedUploadItem.previewUrl}
                    title={selectedUploadItem.file.name}
                    className="h-full w-full rounded-lg bg-white"
                  />
                )}
              </div>
            </div>
          </div>
        )}
    </div>
  );
}