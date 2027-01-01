import {parseBoardSelectionRequest,prepareBoardSelection} from './aiBoardSelection';
import {parseBoardStyleBackgroundRequest,validateBoardBackgroundAction,type BackgroundState,type BackgroundContext} from './aiBoardStyleBackground';
import {parseBoardFrameRequest} from './aiBoardFrameActions';
import {parseBoardBoundConnectorRequest} from './aiBoardBoundConnectors';
import {parseBoardClipboardRequest,copyBoardClipboard,validateBoardClipboardSlot,clipboardSourceStillCurrent,advanceBoardClipboard,type ClipboardContext,type ClipboardSlot} from './aiBoardClipboard';
import {parseBoardNativeCoreRequest,type NativeCoreContext} from './aiBoardNativeCore';
import type {OcrResult} from "./aiBoardOcr";
import {useBoardAiPanelLayout} from "./boardAiPanelLayout";
import {FORMULA_PHOTO_ENABLED,makeFormulaPhotoSource,type FormulaPhotoSource} from "./aiBoardFormulaPhoto";
import BoardFormulaPhotoReview from "./BoardFormulaPhotoReview";
import {ocrCriticalTokens} from "./aiBoardOcrRaster";
import {visibleOcrImageTarget,renderedOcrImageVisible} from "./aiBoardOcrSource";
import {parseLabPreparationRequest,numberedLabCondition,buildLabPreparation} from "./aiBoardLabPreparation";
import {parseExperimentRequest,parseExperimentCondition,buildExperiment,experimentExamples} from "./aiBoardExperiment";
import {applyGraphAssistant,supportsGraphAssistant,graphAssistantHelp} from "./aiBoardGraphDraft";
import BoardNativeDraftAssistant from "./BoardNativeDraftAssistant";
import {applyNativeDraftCommand,type NativeDraft} from "./aiBoardNativeDraft";
import {captureTouchTapClock,touchTapWithin,type TouchTapClock} from "./touchTapTiming";
import {useBoardMotion} from "./useBoardMotion";
import {connectorItemFromPoints,syncBoundConnectors,rebuildBoardConnector} from "./boardConnectorProjection";
import LektrusChemistryCollectionAction from "./LektrusChemistryCollectionAction";
import {pwaInstall,usePwaInstall} from "./pwaInstall";
import UserAvatar from "./UserAvatar";
import { lazy, memo, Suspense, useCallback, useEffect, useId, useMemo, useRef, useLayoutEffect, useState, type PointerEvent as PE, type CSSProperties } from "react";
import { compileGraphExpression } from "./lektrusGraphExpression";
import { boardWorldTransform, boardOverlayTransform, fitBoardCamera } from "./boardPanTransform";
import { minimapViewport, minimapExtent, minimapViewBox, minimapTarget, minimapContentBounds, type MinimapRect } from "./boardMinimap";
import {BoardMinimapMarkers,collectMinimapObjects} from "./BoardMinimapMarkers";
import { planCompositeBoardDrag, connectorDragEndpoints, paintBoardDeformedConnector, canCompositeBoardRotation, translatedBoardDragItems, paintBoardDragTranslation, clearBoardDragTranslation, paintBoardRotationPreview, clearBoardRotationPreview, type ConnectorDragTarget } from "./boardDragCompositor";
import { canCompositeGroupRotation, rotatedGroupItems, paintGroupRotationFrame, clearGroupRotationFrame, type GroupRotationTarget } from "./boardGroupRotationCompositor";
import { canCompositeBoardResize, paintBoardResizePreview, type ResizePreviewTarget } from "./boardResizeCompositor";
import { boardGridTransform } from "./boardBackgroundPan";
import { chemistryBoardHasContent } from "./lektrusChemistryBoardLifecycle";
import { createPortal, flushSync } from "react-dom";
import MobileBoardEditorPortal, { dismissEditorBackdropInput, fitMobileEditorViewport } from "./MobileBoardEditorPortal";
import { useTouchBoardMenuViewport } from "./useTouchBoardMenuViewport";
import { menuRoots, useTransientMenuDismissal } from "./useTransientMenuDismissal";
import { normalizeSelectionRect, itemsInsideRect, type SelectionRect } from "./rectSelection";
import { boardObjectAtInertPointerTarget } from "./boardObjectDragSurface";
import { buildBoardDragSnapIndex, snapBoardDrag, type BoardDragSnapIndex } from "./boardDragSnapIndex";
import { applyBoardSelectionCursor, clearBoardSelectionCursor, selectionCursorForGesture, selectionCursorForTarget } from "./lektrusSelectionCursor";
import "./App.css";
import {Shape,BoardTextDisplay,BoardStickyText,BoardFrameTitle,BoardStickerInk} from "./BoardObjectVisuals";
import {prepareLegacyRollback,RollbackVersionConflict,type LegacyRollbackEditor,type LegacyRollbackGrant} from "./legacyRollbackEditor";
import {applicationInkToken} from "./applicationInkEntry";
import {selfhostOrigin,cachedSelfhostSession} from "./selfhostApi";
import InkRetainedRecoveryMenu from "./InkRetainedRecoveryMenu";
import GeometryInstruments, { sharedInstrumentPlacement, type InstrumentType } from "./GeometryInstruments";
import { resizedRect, resizedImageRect, initialImageSize, preserveRotatedAnchor } from "./lektrusRotateResize";
import LektrusBoardGeometryPanel, { type BoardGeometryMode } from "./LektrusBoardGeometryPanel";
import LektrusGeometryToolIcon from "./LektrusGeometryToolIcon";
import { addBoardGeometryPoint, linkBoardGeometry, adjustBoardGeometry, constrainBoardGeometry, releaseBoardGeometryConstraint, schoolBoardGeometry, removeBoardGeometryElement, removeBoardGeometrySchoolGroup, editBoardGeometryPoint, resolveBoardGeometrySelection, type BoardGeometryPoint, type BoardGeometryResult } from "./lektrusBoardGeometry";
import "./lektrusBoardGeometryPanel.css";
import LektrusSubjectPicker from "./LektrusSubjectPicker";
import LektrusInterfaceStudio from "./LektrusInterfaceStudio";
const INTERFACE_STUDIO_BOARD_ID="00000000-0000-4000-8000-00000000a11a";
import { LEKTRUS_SCHOOL_SUBJECTS, normalizeLektrusSubject } from "./lektrusSchoolSubjects";
import { queueLectrisBoardOrganization } from "./lectrisOrganizationStore";
import LektrusToolOverflow from "./LektrusToolOverflow";
import LektrusElementsCatalogue from "./LektrusElementsCatalogue";
import { LektrusDataChartView, LektrusDataChartEditor } from "./LektrusDataChart";
import LektrusSubjectToolsPanel from "./LektrusSubjectToolsPanel";
import LektrusSubjectToolIcon from "./LektrusSubjectToolIcons";
import LektrusSchoolDiagramView from "./LektrusSchoolDiagramView";
import { fitGeoMatchingItem } from "./lektrusGeoMatchingLayout";
import { fitLanguageFlashcardItem } from "./languageFlashcardSize";
import { boardObjectTypeName } from "./boardObjectNames";
import { isSchoolDiagramId, isSchoolDiagram } from "./lektrusSchoolDiagramModel";
// Load heavy chemistry/physics editors only when a teacher opens one.
// The board itself stays interactive while its optional tools download.
const LektrusScienceEditor = lazy(() => import("./LektrusScienceEditor"));
const LektrusSchoolDiagramEditor = lazy(() => import("./LektrusSchoolDiagramEditor"));
const LektrusPhysicsGraphEditor = lazy(() => import("./LektrusPhysicsGraphEditor"));
const LektrusOpticsEditor = lazy(() => import("./LektrusOpticsEditor"));
const LektrusMechanicsEditor = lazy(() => import("./LektrusMechanicsEditor"));
const LektrusCircuitEditor = lazy(() => import("./LektrusCircuitEditor"));
const LektrusPeriodicTableEditor = lazy(() => import("./LektrusPeriodicTableEditor"));
const LektrusAtomEditor = lazy(() => import("./LektrusAtomEditor"));
import { mergeLabBench, readLabBench, type LabBench } from "./lektrusChemistryBenchModel";
import LektrusChemicalEquationEditor from "./LektrusChemicalEquationEditor";
import { LektrusSubjectBoardView, LektrusSubjectBoardTaskEditor, isSubjectBoard, boardTone, subjectBoardLocked, entryBelongsToSubject, newSubjectBoardEntry, subjectBoardEntryFilled } from "./LektrusSubjectBoard";
import { LektrusSubjectBoardSolutionEditor } from "./LektrusSubjectBoardSolution";
import { subjectTaskTypeAllowed } from "./lektrusSubjectTaskTemplates";
import { subjectToneForItem, subjectToneForSubject, subjectAccentPalette, subjectEditorStyle } from "./lektrusSubjectAccent";
import { isPhysicsMotionGraph, motionAxisTicks } from "./lektrusPhysicsGraphTicks";
import LektrusPhysicalBoardView from "./LektrusPhysicalBoardView";
import LektrusPhysicsCanvasEditorAction from "./LektrusPhysicsCanvasEditorAction";
import { movePhysicalPart, type PhysicalTarget } from "./lektrusPhysicalBoardMove";
import { mechanicsValid } from "./lektrusMechanicsModel";
import { validOptics } from "./lektrusOpticsModel";
import { circuitIsDocument } from "./lektrusCircuitModel";
import LektrusOrganicView from "./LektrusOrganicView";
import LektrusChemistryIllustration, { isChemicalIllustration } from "./LektrusChemistryIllustration";
import { analyzeOrganicStructure } from "./lektrusOrganicFormula";
import { layoutScienceLabels } from "./lektrusScienceLabelLayout";
import { constructionLabelEdge, geometryLabelLayout } from "./lektrusGeometryLabelLayout";
import { graphCurvePath } from "./lektrusGraphCurve";
import LektrusCircuitView from "./LektrusCircuitView";
import { circuitFromLegacyItem } from "./lektrusCircuitModel";
import LektrusPeriodicBoard from "./LektrusPeriodicBoard";
import LektrusAtomView from "./LektrusAtomView";
import { defaultAtomModel } from "./lektrusAtomModel";
import ScienceCircuitGlyph from "./ScienceCircuitGlyph";
import LektrusGraphEditor, { appendFreeSketchPoint, appendFreeSketchBoard, closeFreeSketch, closeFreeSketchBoard, freeSketchClosingIndex, removeGraphPoint, removeGraphBoardPoint, type GraphDraft } from "./LektrusGraphEditor";
import { nextGeometryPointLabel, repairGeometryPointLabels } from "./lektrusGeometryPointNames";
import { geometryAngle, geometryDistance, geometryPolygonMetrics, formatGeometryMetric } from "./lektrusGeometryPrecision";
import { magneticGeometrySnap, moveGeometryVertex } from "./lektrusGeometryConstraints";
import LektrusFractionEditor, { LektrusFractionView } from "./LektrusFraction";
import { subjectToolsFor, makeSubjectToolItem } from "./lektrusSubjectToolRegistry";
import { formatPiRadians, makeMathPresetItem } from "./lektrusMathPresets";
import { isSolidFigure, projectSolid, projectSolidAxis, projectSolidSurfaces, projectSolidEdges, solidDimensionEdgePairs } from "./lektrusSolid3d";
import { useAdaptiveBoardToolbar } from "./useAdaptiveBoardToolbar";
import ViewerInkLayer from "./ViewerInkLayer";
import {transformMasks} from "./inkAreaMask";
import {inkRunBounds,inkRasterBounds} from "./inkSpatialIndex";
import {allocateInkLayerBudgets} from "./inkCanvasBudget";
import { LectrisQuickProperties, LectrisObjectInspector } from "./LectrisObjectEditor";
import { placeImageCrop } from "./imageCropGeometry";
import {resolvePdfAction,nextPdfPage} from "./boardPdfActions";
import { detectImageContentCropFromElement, fitImageFrameAspect } from "./imageAutoCrop";
import LektrusColorPicker from "./LektrusColorPicker";
import LectrisToolbarSettings from "./LectrisToolbarSettings";
import LectrisPanelSettings from "./LectrisPanelSettings";
import { defaultLectrisPanelLayout, normalizeLectrisPanelLayout, readLectrisPanelLayout, type LectrisPanelLayout } from "./lectrisPanelLayout";
import { clearAiBoardTransfer, peekAiBoardTransfer, recordLocalAiGeneration } from "./aiLocalStore";
import { createAiBoardItems } from "./aiBoardTransfer";
import { assistantContextItems, boardItemsForAiDraft, isCurriculumCreationRequest, prepareBoardAiDraft, type BoardAiPreparedDraft } from "./aiBoardDraftFlow";
import BoardAiDraftPreview from "./BoardAiDraftPreview";
import { parseObjectResponseRequest, resolveObjectResponseRequest } from "./aiBoardObjectResponseRequest";
import { prepareObjectResponse, validateObjectResponse, verifyObjectResponseReadback, renderedObjectResponseTarget, type ResponseContext, type ResponsePrepared } from "./aiBoardObjectResponse";
import { canInvokeBoardEditorEntry, parseBoardEditorEntry, resolveSubjectEditorTool, resolveSelectedEditorTarget, resolveSubjectWorksheetDestination } from "./aiBoardSubjectEntry";
import { boardItemBounds, createBoardAssistantObject, findBoardItems, parseBoardAssistantCommand, summarizeBoard, summarizeBoardActivity } from "./aiBoardAssistant";
import { resolveBoardTutorTurn, type TutorDialogue } from "./aiBoardTutor";
import { parseBoardAgentPlan } from "./aiBoardAgentPlan";
import { prepareBoardAgentPlan, validateBoardAgentBaseline, verifyBoardAgentReadback, type BoardAgentReady } from "./aiBoardAgentExecution";
import { aiTopicPlaceholder, type CurriculumAiLevel, type CurriculumAiTool } from "./aiCurriculumGenerator";
import { loadCurriculumSubjectModel } from "./aiSubjectIntentClassifier";
import { type AccountRole } from "./accountRoleStore";
import { materialBlob, markMaterialUsed, type Material } from "./materialsStore";
import ShareDialog from "./ShareDialog";
import { Capacitor } from "@capacitor/core";
import { BOARD_ROLE_LABELS, PARTICIPANT_ROLE_LABELS, participantRoleFor, type AuthUser } from "./authStore";
import { boardStorageKey, touchBoard, type BoardSummary } from "./boardStore";
import {accountBoardStorageKey,readBoardDraft,createBoardDraftSerializer,writeScopedBoardCache,markPermissionDraftHold,readPermissionDraftHold,archivePermissionDraft,sealPermissionDraft,savePermissionDraftImmediately} from "./boardDraftStorage";
import LegacyRetainedRecoveryMenu from "./LegacyRetainedRecoveryMenu";
import { isRemoteBackendEnabled, getRemoteBoardDocument, saveRemoteBoardDocument, adminSaveRemoteBoardDocument, type RemoteBoardDocument } from "./backend";
import {boardSaveStage,permissionDraftExitNotice,permissionPendingNotice,permissionReadyNotice,permissionRecoveryReason,unconfirmedSaveNotice} from "./boardPermissionNotices";
import { selfhostReadDocument, selfhostReadReconcileDocument, selfhostReadDocumentVersion, selfhostSaveDocument, selfhostStartInkPipeline, selfhostWatchDocument, selfhostSubscribeBoard, selfhostSetBoardBackground, selfhostLogBoardSync, selfhostJournalRevisionWaitStarted, selfhostJournalRevisionWaitSettled, selfhostJournalRevisionReceived, selfhostJournalRevisionApplied, selfhostStartBoardJournal, selfhostExportBoardSync, selfhostDecideAttachment, SelfhostHttpError, type InkCommitCursor, type SelfhostCommittedCursor } from "./selfhostApi";
import { setSelfhostBoardMode } from "./assetStore";
import { savePersonalBoardTemplate } from "./templatesStore";
import { subscribeBoardDocument, type RealtimeStatus } from "./boardRealtime";
import { readDeveloperPreferences, writeDeveloperPreferences } from "./developerPreferences";
import { canChangeSharedBoardMetadata, boardRoleCapabilities, canUseBoardCreationTool, isStudentProtectedBoardObject, canTransformStudentBoardObject, restrictStudentDiagramChange, BOARD_ROLE_PREVIEW_LABELS, toolbarPreferenceKey, normalizeToolbarPins, resolveToolbarPins, TOOLBAR_DEFAULT_DESKTOP, TOOLBAR_DEFAULT_TOUCH, type BoardRolePreview } from "./lektrusBoardRolePreview";
import { subscribeBoardPresence, type BoardPresenceUser } from "./boardPresence";
import { trackBoardVisit, listBoardVisits, type BoardVisit } from "./boardVisits";
import BoardVisitHistoryDialog from "./BoardVisitHistoryDialog";
import { connectBoardCursorChannel, type BoardCursorChannel } from "./boardBroadcast";
import { createRemoteCursorStore } from "./boardRemoteCursors";
import { RemoteCursorOverlay, RemoteCursorCount } from "./RemoteCursorOverlay";
import {participantColors,fallbackParticipantColor} from "./boardParticipantColors";
import {boardIdleExpired,boardIdleRemaining} from "./boardIdle";
import { DURABLE_INK_SYNC_MS, hasDurableInk, peerRemovedDurableInk, removeDurableInk, writeDurableInk } from "./boardDurableInk";
import { connectBoardViewControl, type BoardViewControlChannel } from "./boardViewSync";
import { connectBoardWorkChannel, type BoardWorkChannel, type RemoteWorkState, type BoardObjectPose } from "./boardWorkSync";
import { objectPoseOrigin, objectPoseMatches, createCurrentItemIndex } from "./boardObjectMotion";
import { connectAttachmentApprovalChannel, type AttachmentApprovalChannel, type AttachmentApprovalRequest, type AttachmentApprovalResult } from "./boardAttachmentApprovalSync";
import { createDocumentFingerprintReader, isForeignSuccessor, isOwnRemoteRevision, remoteUpdateDecision, remoteSaveRetryDelay, canReleaseDeniedSaveRetry, createVisibleFrameSampler, canonicalCheckpointFingerprints } from "./boardSync";
import { mergeEditedValue, editorDiff, applyEditorOps, withMotionPointIds } from "./lektrusLiveEditorMerge";
import { mergeOrganicBoardEdit } from "./lektrusOrganicLiveDraft";
import {readTableGrid,identifyTableGrid,tableGridConflict,collectTableGridConflicts,readTableConflictDrafts,archiveTableConflictDrafts,tableGridFields,type TableConflictDraft} from "./lektrusLiveEditorMerge";
import {checklistAddresses,legacyStudyActionMatches,legacyStudyFields,legacyStudyResponseFields,studyEditorConflict,collectStudyEditorConflicts,readStudyConflictDrafts,archiveStudyConflictDrafts,captureChartRecoveryDraft,type StudyConflictDraft} from "./lektrusLiveEditorMerge";
import {boardObjectLiveOps,boardDraftLiveOps,boardModalDraftOps,isLiveBoardObjectField,boardLiveContent} from "./boardLiveObjectEdits";
import {formulaModalDraft,normalizedFormulaDraft,formulaModalPatch,frameNotesModalPatch} from "./lektrusScalarModalDraft";
import { labLiveEditorDiff, applyLabLivePreview } from "./lektrusLabLiveSync";
import { labSimulationCheckpointDelayMs } from "./lektrusLabPersistence";
import { mergeBoardDocumentEdits, mergeBoardItems, mergeDetachedBoardItem, prepareCommittedBoardProjection, projectCommittedBoardItems, type CommittedBoardProjection, type CommittedProjectionEqualityCache } from "./lektrusBoardThreeWayMerge";
import {personalBoardEdit,applyPersonalBoardEdit, reattributeRestoredSharedInk,beginTextEdit,updateTextEdit,rebaseTextEdit,type TextEditSession,type PersonalBoardEdit,appendBoardSnapshotHistory} from "./lektrusPersonalBoardHistory";
import { stampNewBoardItemAuthors, canRemoveBoardItem, blockedBoardItemRemovals, isLockableBoardItem, canCropBoardImage, blockedBoardImageCrops, blockedStudentObjectEdits, canEditMathDefinition, canOpenStandaloneChemicalEditor, acceptedLegacyEditorDraft, partitionStudentDraftInserts, preserveRejectedStudentInserts } from "./lektrusBoardObjectAuth";
import { parseDocument, parseRealtimeDocument, type RealtimeItemCache, packDocumentInk, expandDocumentInk, isInkItem, graphPointLimit, type ShapeType, type ConnectorStyle, type ArrowHeadStyle, type ConnectorRouting, type ConnectorBinding, type Point, type View, type Item, type DocumentData, type BoardBackground, normalizeBoardBackground } from "./boardModel";
import { boardBackgroundAppearance } from "./boardBackground";
import { eraseInkAlongPath, type EraserMode } from "./inkEraser";
import { eraseStickerInk, eraserSweepBounds, resizeStickerInk, stickerAt, stickerInkPixels, cachedStickerVisualBounds } from "./stickerInk";
import {coordinatePlaneViewport,graphPointSnapEnabled,isCoordinatePlane,isCoordinatePointGraph,planeAxisLabelFont,planeAxisLayout,planeLabelHalfWidth,isPlaneMajorTick,planePointFromClient,resizeCoordinatePlane,zoomCoordinatePlane,resolveCoordinatePointIndex,type CoordinatePoint} from "./coordinatePlane";
import { inkIdsInLasso } from "./inkLasso";
import { hitTestInk } from "./inkHitTest";
import { ensureBoardAssets, getAsset, getOcrBoardAsset, getDisplayAsset, putAsset, retainAssetObjectUrl } from "./assetStore";
import { readInkPreferences, writeInkPreferences, withInkSetting } from "./inkPreferences";
import { readBoardSessionTool, writeBoardSessionTool } from "./boardToolSession";
import { cachedBoardPreview, scheduleBackgroundBoardPreview } from "./boardPreview";
import { getBoardHistoryVersion, listBoardActivity, listBoardHistory, type BoardHistoryEntry } from "./historyStore";
import { changesSinceLastVisit, recentBoardHistory } from "./boardHistoryUtils";
import { createBoardComment, listBoardComments, listBoardCommentParticipants, setBoardCommentResolved, type BoardCommentParticipant, type BoardCommentThread } from "./commentThreadsStore";
import { subscribeBoardComments } from "./commentRealtime";
import { LinkMediaPlayer, resolveLinkMedia } from "./linkMedia";
import { portableContents, withStoredAttachments, type StoredAttachment, safeBackupName, validatePortableBundle, type PortableBoardBundle } from "./backupStore";
import { saveExport } from "./nativeFileExport";
import { usesEmbeddedPdf } from "./embeddedPdf";
import type { AttachmentPreview } from "./AttachmentPreviewDialog";
const PdfPageCanvas=lazy(()=>import("./PdfPageCanvas"));
const AttachmentPreviewDialog=lazy(()=>import("./AttachmentPreviewDialog"));

const createId = (): string => {
  const native = globalThis.crypto?.randomUUID;
  if (typeof native === "function") {
    try { return native.call(globalThis.crypto); } catch { /* use fallback below */ }
  }
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0"));
  return `${hex.slice(0,4).join("")}-${hex.slice(4,6).join("")}-${hex.slice(6,8).join("")}-${hex.slice(8,10).join("")}-${hex.slice(10).join("")}`;
};

const russianCountWord = (count: number, one: string, few: string, many: string) => {
  const lastTwo = count % 100;
  const last = count % 10;
  if (last === 1 && lastTwo !== 11) return one;
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return few;
  return many;
};

type Tool =
  | "select"
  | "hand"
  | "lasso"
  | "sticky"
  | "text"
  | "shape"
  | "pen"
  | "marker"
  | "eraser"
  | "connector"
  | "frame"
  | "comment"
  | "table"
  | "formula"
  | "graph"
  | "checklist"
  | "quiz"
  | "flashcard"
  | "cover"
  | "media"
  | "linkmedia";

type IconName =
  | Tool
  | "search" | "present" | "layers" | "undo" | "redo" | "close"
  | "duplicate" | "copy" | "lock" | "unlock" | "group" | "ungroup"
  | "rotate-left" | "rotate-right" | "reset-rotation" | "more" | "rename"
  | "layer-down" | "layer-up" | "send-back" | "send-front" | "trash"
  | "align-left" | "align-center-x" | "align-right" | "align-top" | "align-center-y" | "align-bottom"
  | "distribute-x" | "distribute-y" | "open" | "download" | "eye" | "eye-off"
  | "frame-contents" | "fit" | "grid" | "dots" | "plain" | "line" | "arrow-one" | "arrow-double" | "elbow" | "link" | "unlink" | "label" | "zoom-in" | "zoom-out" | "snap" | "chevron-left" | "chevron-right"
  | "section-arrows" | "section-create" | "section-shapes" | "section-data" | "section-assignments" | "section-media"
  | "templates" | "comments" | "check" | "plus" | "minus" | "presentation-order"
  | "checklist" | "quiz" | "cover" | "flip" | "robot" | "fullscreen" | "timer" | "laser" | "spotlight" | "slides" | "play" | "pause" | "reset" | "keyboard" | "settings" | "add-person";

const iconBody = (name: IconName) => {
  switch (name) {
    case "settings": return <><circle cx="12" cy="12" r="3"/><path d="M10 3h4l.6 2.2 1.7.9 2.1-.7 2 3.5-1.6 1.6v2l1.6 1.6-2 3.5-2.1-.7-1.7.9L14 21h-4l-.6-2.2-1.7-.9-2.1.7-2-3.5 1.6-1.6v-2L3.6 9.9l2-3.5 2.1.7 1.7-.9L10 3Z"/></>;
    case "add-person": return <><circle cx="9" cy="8" r="3"/><path d="M3.5 19c.5-3.5 2.5-5.5 5.5-5.5s5 2 5.5 5.5M18 8v8M14 12h8"/></>;
    case "select": return <path d="M4.5 3.5 18.8 11.4l-6.5 1.2-2.7 6.1L4.5 3.5Z"/>;
    case "hand": return <><path d="M7.5 11V7.7a1.5 1.5 0 0 1 3 0V10"/><path d="M10.5 10V6.2a1.5 1.5 0 0 1 3 0V10"/><path d="M13.5 10V7a1.5 1.5 0 0 1 3 0v5"/><path d="M7.5 10.2 6.4 9.1a1.6 1.6 0 0 0-2.3 2.2l4.5 6.1A4 4 0 0 0 11.8 19h1.7a5 5 0 0 0 5-5v-3a1.5 1.5 0 0 0-3 0v1"/></>;
    case "lasso": return <><path d="M18.6 9.2c.6 3.3-2.5 6.2-7.1 6.7C7 16.4 3.6 14.5 3.5 11.7c-.2-3.1 2.8-5.9 7.4-6.2 4.1-.3 7.1 1.2 7.7 3.7Z" strokeDasharray="3 2"/><path d="M11.3 15.9c.6 2.8 2.7 4.6 4.9 3.9 1.6-.5 2-2.5.7-3.2-1.3-.7-2.7.2-2.2 1.1"/></>;
    case "pen": return <><path d="m4.5 19.5 4.8-1.1L19 8.7a2.15 2.15 0 0 0-3-3L6.3 15.4l-1.8 4.1Z"/><path d="m13.7 7.9 3.3 3.3M7.1 15.2l2.6 2.6"/><path d="M3.7 21h6" opacity=".5"/></>;
    case "marker": return <><path d="m4.5 15.6 9.9-10a1.9 1.9 0 0 1 2.7 0l2 2a1.9 1.9 0 0 1 0 2.7l-9.8 9.8H4.5v-4.5Z"/><path d="m13.1 7 4.6 4.5M6.2 16.6l2.2 2.2"/><path d="M3 21h11" strokeWidth="2.6"/></>;
    case "eraser": return <><path d="m4.7 12 7.1-7.1a2 2 0 0 1 2.8 0l4.5 4.5a2 2 0 0 1 0 2.8L12.3 19H8l-3.3-3.3a2.6 2.6 0 0 1 0-3.7Z"/><path d="m9.2 8.3 6.2 6.2M12.3 19H21"/></>;
    case "section-arrows": return <><path d="M4 24C9 24 8 15 14 15S20 22 27 7"/><path d="m20.5 9 7-3-1 7"/><circle cx="4" cy="24" r="2.3" fill="var(--lt-raised,#fff)"/><circle cx="14" cy="15" r="2.3" fill="var(--lt-raised,#fff)"/></>;
    case "section-create": return <><path d="M3.5 19 8.5 5l5 14M5.8 13.5h5.4"/><path d="M16 8h5M16 13h5M16 18h4"/></>;
    case "section-shapes": return <><rect x="3" y="3.5" width="9.5" height="9.5" rx="1.8"/><circle cx="17.6" cy="8" r="3.5"/><path d="m9.3 20.5 5.4-8 5.3 8H9.3Z"/></>;
    case "section-data": return <><rect x="2.5" y="4.5" width="11" height="15" rx="2"/><path d="M2.5 10h11M2.5 14.5h11M8 10v9.5"/><path d="M16 19.5v-3.5m3 3.5v-7m3 7v-11" strokeWidth="2.3"/><path d="M15 20h8" strokeWidth="1.3"/></>;
    case "section-assignments": return <><rect x="3.5" y="3.5" width="17" height="17" rx="3"/><path d="m7 10 2 2 3-3M14 10h3M7 16h3M13 16h4"/></>;
    case "section-media": return <><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m5 17 5-5 3.5 3.5 2.6-2.6L19 16"/></>;
    case "connector": return <><path d="M3.5 12h17"/><path d="M14.5 5.5 21 12l-6.5 6.5"/></>;
    case "frame": return <><rect x="4" y="4" width="16" height="16" rx="2" strokeDasharray="3 2"/><rect x="8" y="8" width="8" height="8" rx="1.2"/><path d="M4 7V4h3M17 4h3v3M20 17v3h-3M7 20H4v-3"/></>;
    case "comment": return <><path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 3v-14a2 2 0 0 1 1-2Z"/><path d="M8 9h9M8 13h6"/></>;
    case "table": return <><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M9.5 9.5v10M15.5 9.5v10"/><path d="M6.5 7h2" strokeWidth="2"/></>;
    case "formula": return <><path d="M11.2 5H5l4.5 7L5 19h6.2"/><path d="M14 10.2h6M17 7.2v6"/><path d="m14 18 2-2 2 2 2-2"/></>;
    case "graph": return <><path d="M4 4v16h17M7 15c2.2-1 2.7-7 5.5-7 2.9 0 3.1 6 6.5 3"/><circle cx="12.5" cy="8" r="1.2" fill="currentColor" stroke="none"/><path d="M4 12h17" opacity=".35"/></>;
    case "checklist": return <><rect x="4" y="3.5" width="16" height="17" rx="2"/><path d="m7.1 9 1.6 1.6 2.4-2.8M13.6 9.5h3.5M7 15l1.6 1.6 2.5-2.8M13.6 15.4h3.5"/></>;
    case "quiz": return <><rect x="4.3" y="3.5" width="15.4" height="17" rx="3"/><path d="M9.3 9a2.75 2.75 0 1 1 4.3 2.3c-1.3.9-1.7 1.6-1.7 2.9"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/></>;
    case "robot": return <><rect x="4.5" y="7" width="15" height="12" rx="3"/><path d="M12 7V4M9.5 4h5"/><circle cx="9" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="15" cy="12" r="1.15" fill="currentColor" stroke="none"/><path d="M8.5 16h7M2.5 11v4M21.5 11v4"/></>;
    case "flashcard": return <><rect x="6" y="3.5" width="13" height="16" rx="2"/><path d="M6 7H4.8A1.8 1.8 0 0 0 3 8.8v10A1.8 1.8 0 0 0 4.8 20H14"/><path d="M9.3 8.5h6M9.3 12h4"/><path d="m12.2 16 1.5 1.5 2.5-3"/></>;
    case "cover": return <><rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 11h18M7 8h10"/><path d="m9 15 3 2 3-2" strokeWidth="2"/></>;
    case "flip": return <><path d="M6 7h9a5 5 0 0 1 5 5v1"/><path d="m16 9 4 4 4-4" transform="translate(-4 0)"/><path d="M18 17H9a5 5 0 0 1-5-5v-1"/><path d="m8 15-4-4-4 4" transform="translate(4 0)"/></>;
    case "text": return <><path d="M4 5.5h16M7 5.5v2.8M17 5.5v2.8M12 6v13M8 19h8"/></>;
    case "sticky": return <><path d="M5 4h14v11.4L14.4 20H5V4Z"/><path d="M14.4 20v-4.6H19M8 9h8M8 12h5"/></>;
    case "shape": return <><rect x="3.5" y="4.5" width="8" height="8" rx="1.4"/><circle cx="17.5" cy="8.5" r="3.5"/><path d="m9 20 4.2-6.6L17.5 20H9Z"/></>;
    case "media": return <><rect x="3" y="4.5" width="18" height="15" rx="2"/><circle cx="8" cy="9" r="1.7"/><path d="m4.5 17 5-5 3.5 3 3-2.5 3.6 4.5"/></>;
    case "linkmedia": return <><rect x="2.5" y="5" width="19" height="14" rx="3"/><path d="m21.5 9 2-1.5v9L21.5 15" strokeWidth="1.7"/><path d="m9.8 8.8 5.4 3.2-5.4 3.2z" fill="currentColor" stroke="none"/></>;
    case "search": return <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4 4"/></>;
    case "present": return <><rect x="4" y="5" width="16" height="11" rx="2"/><path d="M12 16v4M8.5 20h7"/><path d="m10 9 5 2.5-5 2.5V9Z"/></>;
    case "layers": return <><path d="m12 4 8 4-8 4-8-4 8-4Z"/><path d="m4 12 8 4 8-4M4 16l8 4 8-4"/></>;
    case "undo": return <><path d="M8 7 4 11l4 4"/><path d="M5 11h8a6 6 0 0 1 6 6"/></>;
    case "redo": return <><path d="m16 7 4 4-4 4"/><path d="M19 11h-8a6 6 0 0 0-6 6"/></>;
    case "close": return <><path d="m7 7 10 10M17 7 7 17"/></>;
    case "duplicate": return <><rect x="8" y="8" width="11" height="11" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>;
    case "copy": return <><rect x="9" y="8" width="11" height="11" rx="2"/><rect x="4" y="4" width="11" height="11" rx="2"/></>;
    case "lock": return <><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/></>;
    case "unlock": return <><rect x="5" y="10" width="14" height="10" rx="2"/><path d="M8 10V7a4 4 0 0 1 7.2-2.4"/></>;
    case "group": return <><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/><path d="M14 4h6v6M4 14v6h6"/></>;
    case "ungroup": return <><rect x="4" y="4" width="7" height="7" rx="1"/><rect x="13" y="13" width="7" height="7" rx="1"/><path d="M20 10V4h-6M4 14v6h6" strokeDasharray="2 2"/></>;
    case "rotate-left": return <><path d="M7 7H3v-4"/><path d="M4 7a8 8 0 1 1 .9 10.8"/></>;
    case "rotate-right": return <><path d="M17 7h4v-4"/><path d="M20 7a8 8 0 1 0-.9 10.8"/></>;
    case "reset-rotation": return <><circle cx="12" cy="12" r="8"/><path d="M12 8v4l3 2"/></>;
    case "more": return <><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/></>;
    case "rename": return <><path d="M5 19h4l10-10a2 2 0 0 0-4-4L5 15v4Z"/><path d="m13.5 6.5 4 4"/></>;
    case "layer-down": return <><path d="m5 8 7-4 7 4-7 4-7-4Z"/><path d="m5 13 7 4 7-4M12 17v4m0 0-2-2m2 2 2-2"/></>;
    case "layer-up": return <><path d="m5 12 7 4 7-4-7-4-7 4Z"/><path d="m5 7 7-4 7 4M12 7V3m0 0-2 2m2-2 2 2"/></>;
    case "send-back": return <><path d="m5 7 7-4 7 4-7 4-7-4ZM5 12l7 4 7-4M5 16l7 4 7-4"/><path d="M3 19V9"/></>;
    case "send-front": return <><path d="m5 8 7-4 7 4-7 4-7-4ZM5 13l7 4 7-4"/><path d="M21 5v10"/></>;
    case "trash": return <><path d="M5 7h14M9 7V4h6v3M8 10v7M12 10v7M16 10v7M6.5 7l1 13h9l1-13"/></>;
    case "align-left": return <><path d="M5 4v16M8 7h10M8 12h7M8 17h9"/></>;
    case "align-center-x": return <><path d="M12 4v16M6 7h12M8 12h8M5 17h14"/></>;
    case "align-right": return <><path d="M19 4v16M6 7h10M9 12h7M7 17h9"/></>;
    case "align-top": return <><path d="M4 5h16M7 8v10M12 8v7M17 8v9"/></>;
    case "align-center-y": return <><path d="M4 12h16M7 6v12M12 8v8M17 5v14"/></>;
    case "align-bottom": return <><path d="M4 19h16M7 6v10M12 9v7M17 7v9"/></>;
    case "distribute-x": return <><path d="M4 5v14M20 5v14M8 8v8M12 6v12M16 8v8"/></>;
    case "distribute-y": return <><path d="M5 4h14M5 20h14M8 8h8M6 12h12M8 16h8"/></>;
    case "open": return <><path d="M14 5h5v5M19 5l-8 8"/><path d="M17 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h5"/></>;
    case "download": return <><path d="M12 4v11M8 11l4 4 4-4"/><path d="M5 19h14"/></>;
    case "eye": return <><path d="M3 12s3-5 9-5 9 5 9 5-3 5-9 5-9-5-9-5Z"/><circle cx="12" cy="12" r="2.5"/></>;
    case "eye-off": return <><path d="m4 4 16 16"/><path d="M9.5 7.4A9.7 9.7 0 0 1 12 7c6 0 9 5 9 5a14 14 0 0 1-2.1 2.6M6.1 8.1C4.1 9.5 3 12 3 12s3 5 9 5c1 0 1.9-.1 2.7-.4"/><path d="M10.4 10.4a2.5 2.5 0 0 0 3.2 3.2"/></>;
    case "frame-contents": return <><rect x="4" y="5" width="16" height="14" rx="2"/><circle cx="9" cy="10" r="1.5"/><rect x="12" y="9" width="4" height="4" rx=".7"/><path d="M8 16h8"/></>;
    case "fit": return <><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></>;
    case "grid": return <><path d="M4 4h16v16H4zM10 4v16M16 4v16M4 10h16M4 16h16"/></>;
    case "dots": return <>{[6,12,18].flatMap((x) => [6,12,18].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="1" fill="currentColor" stroke="none"/>))}</>;
    case "plain": return <rect x="4" y="5" width="16" height="14" rx="2"/>;
    case "line": return <path d="M4 12h16"/>;
    case "arrow-one": return <><path d="M4 12h15"/><path d="m15 8 4 4-4 4"/></>;
    case "arrow-double": return <><path d="M5 12h14"/><path d="m9 8-4 4 4 4M15 8l4 4-4 4"/></>;
    case "elbow": return <><path d="M4 6h7v12h9"/><path d="m16 14 4 4-4 4"/></>;
    case "link": return <><path d="M9.5 14.5 7 17a3 3 0 0 1-4-4l3-3a3 3 0 0 1 4 0"/><path d="m14.5 9.5 2.5-2.5a3 3 0 0 1 4 4l-3 3a3 3 0 0 1-4 0"/><path d="m8.5 15.5 7-7"/></>;
    case "unlink": return <><path d="M8 16 7 17a3 3 0 0 1-4-4l3-3a3 3 0 0 1 3.5-.4"/><path d="M16 8 17 7a3 3 0 0 1 4 4l-3 3a3 3 0 0 1-3.5.4"/><path d="m4 4 16 16"/></>;
    case "label": return <><rect x="4" y="6" width="16" height="12" rx="2"/><path d="M8 10h8M8 14h5"/></>;
    case "zoom-in": return <><circle cx="10.5" cy="10.5" r="5.5"/><path d="M10.5 8v5M8 10.5h5M15 15l4 4"/></>;
    case "zoom-out": return <><circle cx="10.5" cy="10.5" r="5.5"/><path d="M8 10.5h5M15 15l4 4"/></>;
    case "snap": return <><path d="M5 4v10a7 7 0 0 0 14 0V4h-5v10a2 2 0 0 1-4 0V4H5Z"/><path d="M5 9h5M14 9h5"/></>;
    case "chevron-left": return <path d="m15 5-7 7 7 7"/>;
    case "chevron-right": return <path d="m9 5 7 7-7 7"/>;
    case "templates": return <><rect x="4" y="4" width="7" height="7" rx="1.2"/><rect x="13" y="4" width="7" height="7" rx="1.2"/><rect x="4" y="13" width="7" height="7" rx="1.2"/><path d="M13 16.5h7M16.5 13v7"/></>;
    case "comments": return <><path d="M4 5h16v11H9l-5 4V5Z"/><path d="M8 9h8M8 12h6"/></>;
    case "check": return <path d="m5 12 4 4L19 6"/>;
    case "plus": return <path d="M12 5v14M5 12h14"/>;
    case "minus": return <path d="M5 12h14"/>;
    case "presentation-order": return <><path d="M6 5h12M6 10h12M6 15h7"/><path d="m15 15 3 3 3-3M18 12v6"/></>;
    case "fullscreen": return <><path d="M8 3H3v5M16 3h5v5M8 21H3v-5M16 21h5v-5"/></>;
    case "timer": return <><circle cx="12" cy="13" r="7"/><path d="M9 3h6M12 6V3M12 10v4l3 2"/></>;
    case "laser": return <><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="7" opacity=".45"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/></>;
    case "spotlight": return <><circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/><path d="m4.9 4.9 2.1 2.1M17 17l2.1 2.1M19.1 4.9 17 7M7 17l-2.1 2.1"/></>;
    case "slides": return <><rect x="4" y="5" width="12" height="9" rx="1.5"/><path d="M8 18h12V9M7 18h1"/></>;
    case "play": return <path d="m9 6 9 6-9 6V6Z"/>;
    case "pause": return <><path d="M9 6v12M15 6v12"/></>;
    case "reset": return <><path d="M6 7H3V4"/><path d="M4 7a8 8 0 1 1 1.2 10"/></>;
    case "keyboard": return <><rect x="3" y="6" width="18" height="12" rx="2"/><path d="M6 9h2M10 9h2M14 9h2M18 9h1M6 12h2M10 12h2M14 12h2M18 12h1M7 15h10"/></>;
  }
};

function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
  // A consistent 24px optical grid for all five main tool categories.
  // The legacy section-arrows glyph retains its 32px viewBox.
  const compactCategory = name === "section-create" || name === "section-shapes" ||
    name === "section-data" || name === "section-assignments" || name === "section-media";
  return (
    <svg className="ui-icon" width={size} height={size} viewBox={name==="section-arrows"?"0 0 32 32":"0 0 24 24"} fill="none" stroke="currentColor" strokeWidth={compactCategory?1.9:name==="section-arrows"?2.4:1.9} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {iconBody(name)}
    </svg>
  );
}

function loadInitial(storageKey: string, defaultTitle = "Новая доска") {
  const empty: DocumentData = {
    version: 1,
    title: defaultTitle,
    view: { x: 0, y: 0, zoom: 1 },
    items: [],
  };
  try {
    const raw = localStorage.getItem(storageKey);
    return { data: raw ? parseDocument(raw) : empty, error: "" };
  } catch {
    return {
      data: empty,
      error: "Не удалось прочитать сохранение. Оно не перезаписано.",
    };
  }
}
const Ink = memo(function Ink({ item }: { item: Item }) {
  const maskId = "ink-mask-"+useId();
  const masks=item.inkMasks;
  return (
    <svg
      width={item.width}
      height={item.height}
      style={{ overflow: "visible" }}
    >
      {!!masks?.length&&<defs><mask id={maskId} maskUnits="userSpaceOnUse" x={-2} y={-2} width={item.width+4} height={item.height+4}><rect x={-2} y={-2} width={item.width+4} height={item.height+4} fill="white"/>{masks.map(([x,y,u,v,r],i)=>x===u&&y===v?<circle key={i} cx={x} cy={y} r={r} fill="black"/>:<line key={i} x1={x} y1={y} x2={u} y2={v} stroke="black" strokeWidth={2*r} strokeLinecap="round"/>)}</mask></defs>}
      <g mask={masks?.length?`url(#${maskId})`:undefined} opacity={item.kind === "marker" ? 0.32 : 1}>
        {item.points?.length === 1 ? (
          <circle
            cx={item.points[0].x}
            cy={item.points[0].y}
            r={(item.weight ?? 3) / 2}
            fill={item.color}
          />
        ) : (
          <polyline
            points={item.points?.map((p) => `${p.x},${p.y}`).join(" ")}
            fill="none"
            stroke={item.color}
            strokeWidth={item.weight}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </g>
    </svg>
  );
}, (previous, next) => previous.item === next.item);

type Bounds = { x: number; y: number; width: number; height: number };
type GuideState = { x?: number; y?: number };
type ContextMenuState = { x: number; y: number } | null;

type Gesture = {
  dragging?: boolean;
  pointer: number;
  start: Point;
  view: View;
  before: Item[];
  restore?: Item[];
  ids: string[];
  path: Point[];
  mode: "pan" | "hand-smart" | "marquee" | "drag" | "lasso" | "draw" | "erase" | "resize" | "rotate" | "connector" | "connector-end";
  handHitIds?: string[];
  handMoveSelection?: boolean;
  handle?: string;
  transformItem?: Item;
  transformItems?: Item[];
  transformBounds?: Bounds;
  imageAspect?:number;
  ink?: { id: string; kind: "pen" | "marker"; color: string; weight: number };
  sticker?: Item;
  inkInterrupted?: boolean;
  additive: boolean;
  connectorStartBinding?: ConnectorBinding;
  connectorEndBinding?: ConnectorBinding;
};
const tools: { id: Tool; icon: IconName; label: string; dividerAfter?: boolean }[] = [
  { id: "select", icon: "select", label: "Выделение прямоугольником · V / М", dividerAfter: true },
  // The hand is exposed only by touch-specific UI. It must still be in the
  // shared registry: tablet/mobile toolbar buttons resolve their icon and label here.
  { id: "hand", icon: "hand", label: "Рука · перемещение доски" },
  { id: "lasso", icon: "lasso", label: "Петля · выделение всех объектов · Q / Й" },
  { id: "pen", icon: "pen", label: "Карандаш · P / З" },
  { id: "marker", icon: "marker", label: "Маркер · M / Ь" },
  { id: "eraser", icon: "eraser", label: "Ластик · E / У", dividerAfter: true },
  { id: "connector", icon: "connector", label: "Связь / стрелка · C / С" },
  { id: "frame", icon: "frame", label: "Фрейм / раздел · F / А" },
  { id: "text", icon: "text", label: "Текст · T / Е" },
  { id: "sticky", icon: "sticky", label: "Стикер · S / Ы" },
  { id: "shape", icon: "shape", label: "Фигуры · R / К" },
  { id: "table", icon: "table", label: "Таблица · B / И" },
  { id: "formula", icon: "formula", label: "Формула · X / Ч" },
  { id: "graph", icon: "graph", label: "График функции · Y / Н" },
  { id: "checklist", icon: "checklist", label: "Чек-лист / задание · K / Л" },
  { id: "quiz", icon: "quiz", label: "Вопрос / мини-тест · G / П" },
  { id: "flashcard", icon: "flashcard", label: "Карточка вопрос–ответ · J / О" },
  { id: "cover", icon: "cover", label: "Шторка / открыть ответ · U / Г", dividerAfter: true },
  { id: "media", icon: "media", label: "Фото / PDF · I / Ш" },
  { id: "linkmedia", icon: "linkmedia", label: "Видео · L / Д" },
];
const toolShortLabel: Record<Tool, string> = {
  select:"Выбрать",hand:"Двигать",lasso:"Петля",pen:"Карандаш",marker:"Маркер",eraser:"Ластик",
  connector:"Стрелка",frame:"Фрейм",comment:"Комментарий",text:"Текст",sticky:"Стикер",shape:"Фигуры",
  table:"Таблица",formula:"Формула",graph:"График",checklist:"Чек-лист",quiz:"Тест",flashcard:"Карточка",
  cover:"Шторка",media:"Фото / PDF",linkmedia:"Видео",
};

type LectrisSavedLayout={id:string;name:string;mode:"standard"|"lesson"|"focus";pinned:Tool[];panels?:LectrisPanelLayout};
const mobileToolGroups: { label:string; tools:Tool[] }[] = [
  { label:"Навигация", tools:["select","hand","lasso"] },
  { label:"Рисование", tools:["pen","marker","eraser"] },
  { label:"Текст", tools:["text","sticky","frame"] },
  { label:"Фигуры", tools:["shape","connector"] },
  { label:"Таблицы и диаграммы", tools:["table","graph"] },
  { label:"Задания", tools:["checklist","quiz","flashcard","cover"] },
  { label:"Фото, PDF и видео", tools:["media","linkmedia"] },
];



const keyTools: Record<string, Tool> = {
  KeyV: "select",
  KeyQ: "lasso",
  KeyT: "text",
  KeyS: "sticky",
  KeyR: "shape",
  KeyP: "pen",
  KeyM: "marker",
  KeyE: "eraser",
  KeyC: "connector",
  KeyF: "frame",
  KeyB: "table",
  KeyX: "formula",
  KeyY: "graph",
  KeyK: "checklist",
  KeyG: "quiz",
  KeyJ: "flashcard",
  KeyU: "cover",
  KeyI: "media",
  KeyL: "linkmedia",
};
const inside = (p: Point, polygon: Point[]) => {
  let hit = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[i],
      b = polygon[j];
    if (
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x
    )
      hit = !hit;
  }
  return hit;
};

const boundsOf = (list: Item[]): Bounds | null => {
  if (!list.length) return null;
  let x=Infinity,y=Infinity,right=-Infinity,bottom=-Infinity;
  // Avoid four temporary arrays and spreading thousands of arguments each
  // time a dense ink layer or a multi-object selection changes.
  for(const item of list){
    x=Math.min(x,item.x);y=Math.min(y,item.y);
    right=Math.max(right,item.x+item.width);bottom=Math.max(bottom,item.y+item.height);
  }
  return { x, y, width: right - x, height: bottom - y };
};
const visualBoundsOf=(list:Item[])=>minimapContentBounds(list,item=>
  item.kind==="sticky"&&item.stickerInk?.length?cachedStickerVisualBounds(item):item);

const containedByFrame = (frame: Item, source: Item[]): Item[] => source.filter((item) => {
  if (item.id === frame.id || item.hidden || item.kind === "frame") return false;
  const cx = item.x + item.width / 2;
  const cy = item.y + item.height / 2;
  return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
});

const deepItem = (item: Item): Item => ({
  ...item,
  points: item.points?.map((p) => ({ ...p })),
  connectorStart: item.connectorStart ? { ...item.connectorStart } : undefined,
  connectorEnd: item.connectorEnd ? { ...item.connectorEnd } : undefined,
  connectorStartBinding: item.connectorStartBinding ? { ...item.connectorStartBinding } : undefined,
  connectorEndBinding: item.connectorEndBinding ? { ...item.connectorEndBinding } : undefined,
  tableCells: item.tableCells ? [...item.tableCells] : undefined,
  checklistItems: item.checklistItems ? [...item.checklistItems] : undefined,
  checklistDone: item.checklistDone ? [...item.checklistDone] : undefined,
  quizOptions: item.quizOptions ? [...item.quizOptions] : undefined,
});

const cloneItems = (source: Item[], offset = 24): Item[] => {
  const groups = new Map<string, string>();
  const ids = new Map(source.map((item) => [item.id, createId()] as const));
  return source.map((item) => {
    const groupId = item.groupId
      ? groups.get(item.groupId) ?? (() => {
          const id = createId();
          groups.set(item.groupId!, id);
          return id;
        })()
      : undefined;
    const remapBinding = (binding?: ConnectorBinding) => binding && ids.has(binding.itemId)
      ? { ...binding, itemId: ids.get(binding.itemId)! }
      : undefined;
    return {
      ...deepItem(item),
      id: ids.get(item.id)!,
      inkRoot: undefined, inkTrace: undefined,
      x: item.x + offset,
      y: item.y + offset,
      connectorStartBinding: remapBinding(item.connectorStartBinding),
      connectorEndBinding: remapBinding(item.connectorEndBinding),
      commentTargetId: item.commentTargetId && ids.has(item.commentTargetId) ? ids.get(item.commentTargetId) : undefined,
      presentationOrder: item.kind === "frame" ? undefined : item.presentationOrder,
      ...(groupId ? { groupId } : { groupId: undefined }),
      locked: false,
    };
  });
};

const fitItemToRect = (base: Item, rect: Bounds, keepWorldInk=false, resizeHandle=""): Item => {
  let sx = rect.width / Math.max(1, base.width);
  let sy = rect.height / Math.max(1, base.height);
  // Rendered cut capsules preserve their exact form under proportional resize.
  if(base.inkMasks?.length){
    const scale=Math.min(sx,sy);sx=sy=scale;
    rect={...rect,width:base.width*scale,height:base.height*scale};
  }
  const scaled = { ...base, x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  if(isCoordinatePlane(base))return resizeCoordinatePlane(base,scaled,resizeHandle);
  if(base.kind==="sticky")return resizeStickerInk(base,scaled,keepWorldInk);
  if (base.kind === "connector" && base.connectorStart && base.connectorEnd) {
    return {
      ...scaled,
      connectorStart: { x: base.connectorStart.x * sx, y: base.connectorStart.y * sy },
      connectorEnd: { x: base.connectorEnd.x * sx, y: base.connectorEnd.y * sy },
      weight: Math.max(1, (base.weight ?? 3) * Math.sqrt(Math.abs(sx * sy))),
    };
  }
  if (!base.points) return scaled;
  return {
    ...scaled,
    points: base.points.map((p) => ({ x: p.x * sx, y: p.y * sy })),
    ...(base.inkMasks?.length?{inkMasks:transformMasks(base.inkMasks,p=>[p[0]*sx,p[1]*sy],sx)}:{}),
    weight: Math.max(0.5, (base.weight ?? 3) * Math.sqrt(Math.abs(sx * sy))),
  };
};

const snappedConnectorEnd = (start: Point, end: Point, snap45: boolean): Point => {
  if (!snap45) return end;
  const dx = end.x - start.x, dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 1) return end;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return { x: start.x + Math.cos(angle) * distance, y: start.y + Math.sin(angle) * distance };
};

type ConnectorAnchorHit = { point: Point; binding: ConnectorBinding };

const connectorAnchor = (point: Point, items: Item[], threshold: number, excludeId?: string): ConnectorAnchorHit | null => {
  let best: ConnectorAnchorHit | null = null;
  let bestDistance = threshold;
  for (const item of items) {
    if (item.id === excludeId || item.hidden || item.kind === "connector" || item.kind === "frame") continue;
    const left = item.x, right = item.x + item.width, top = item.y, bottom = item.y + item.height;
    const localPoint=point;
    const insideBounds = localPoint.x >= left && localPoint.x <= right && localPoint.y >= top && localPoint.y <= bottom;
    if (!insideBounds && (localPoint.x < left - threshold || localPoint.x > right + threshold || localPoint.y < top - threshold || localPoint.y > bottom + threshold)) continue;
    const clampX = Math.max(left, Math.min(right, localPoint.x));
    const clampY = Math.max(top, Math.min(bottom, localPoint.y));
    const candidates: ConnectorAnchorHit[] = [
      { point: { x: clampX, y: top }, binding: { itemId: item.id, nx: item.width ? (clampX - left) / item.width : .5, ny: 0 } },
      { point: { x: clampX, y: bottom }, binding: { itemId: item.id, nx: item.width ? (clampX - left) / item.width : .5, ny: 1 } },
      { point: { x: left, y: clampY }, binding: { itemId: item.id, nx: 0, ny: item.height ? (clampY - top) / item.height : .5 } },
      { point: { x: right, y: clampY }, binding: { itemId: item.id, nx: 1, ny: item.height ? (clampY - top) / item.height : .5 } },
    ];
    for (const candidate of candidates) {
      const distance = Math.hypot(point.x - candidate.point.x, point.y - candidate.point.y);
      if ((insideBounds && best == null) || distance <= bestDistance) {
        bestDistance = distance;
        best = candidate;
      }
    }
  }
  return best;
};

function Connector({ item }: { item: Item }) {
  const start = item.connectorStart ?? { x: 12, y: item.height / 2 };
  const end = item.connectorEnd ?? { x: item.width - 12, y: item.height / 2 };
  const markerId = `arrow-${item.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const markerStartId = `arrow-start-${item.id.replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const lineColor = item.color ?? "#5355c9";
  const headSize=Math.max(4,Math.min(24,item.arrowHeadSize??8));
  const headStyle=item.arrowHeadStyle??"triangle";
  const headPath=headStyle==="open"?"M0 0 L8 4 L0 8":headStyle==="stealth"?"M0 0 L8 4 L0 8 L2.5 4 Z":headStyle==="diamond"?"M0 4 L4 0 L8 4 L4 8 Z":headStyle==="oval"?"M4 1 A3 3 0 1 1 4 7 A3 3 0 1 1 4 1 Z":"M0 0 L8 4 L0 8 Z";
  return (
    <svg className="connector-svg" width={item.width} height={item.height} viewBox={`0 0 ${item.width} ${item.height}`}>
      <defs>
        <marker id={markerId} markerWidth={headSize} markerHeight={headSize} refX="7" refY="4" orient="auto" markerUnits="userSpaceOnUse" viewBox="0 0 8 8">
          <path d={headPath} fill={headStyle==="open"?"none":lineColor} stroke={headStyle==="open"?lineColor:"none"} strokeWidth="1.35"/>
        </marker>
        <marker id={markerStartId} markerWidth={headSize} markerHeight={headSize} refX="1" refY="4" orient="auto-start-reverse" markerUnits="userSpaceOnUse" viewBox="0 0 8 8">
          <path d={headPath} fill={headStyle==="open"?"none":lineColor} stroke={headStyle==="open"?lineColor:"none"} strokeWidth="1.35"/>
        </marker>
      </defs>
      {item.connectorRouting === "elbow" ? (
        <path
          d={`M ${start.x} ${start.y} H ${(start.x + end.x) / 2} V ${end.y} H ${end.x}`}
          fill="none"
          stroke={lineColor}
          strokeWidth={item.weight ?? 3}
          strokeLinecap="round"
          strokeLinejoin="round"
          markerEnd={item.connectorStyle === "line" ? undefined : `url(#${markerId})`}
          markerStart={item.connectorStyle === "double" ? `url(#${markerStartId})` : undefined}
        />
      ) : (
        <line
          x1={start.x}
          y1={start.y}
          x2={end.x}
          y2={end.y}
          stroke={lineColor}
          strokeWidth={item.weight ?? 3}
          strokeLinecap="round"
          markerEnd={item.connectorStyle === "line" ? undefined : `url(#${markerId})`}
          markerStart={item.connectorStyle === "double" ? `url(#${markerStartId})` : undefined}
        />
      )}
      {item.text.trim() && (
        <g className="connector-label-svg" transform={`translate(${(start.x + end.x) / 2} ${(start.y + end.y) / 2})`}>
          <rect x={-Math.min(90, Math.max(24, item.text.length * 3.8))} y={-11} width={Math.min(180, Math.max(48, item.text.length * 7.6))} height={22} rx={7}/>
          <text x="0" y="4" textAnchor="middle">{item.text.length > 28 ? item.text.slice(0, 27) + "…" : item.text}</text>
        </g>
      )}
    </svg>
  );
}

function AttachmentRequestPreview({request,boardId}:{request:AttachmentApprovalRequest;boardId:string}){
 const [url,setUrl]=useState<string|null>(null);
 useEffect(()=>{let active=true;let objectUrl="";void getAsset(request.assetId,boardId).then(blob=>{if(!active||!blob)return;objectUrl=URL.createObjectURL(blob);setUrl(objectUrl)}).catch(()=>{});return()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl)}},[request.assetId,boardId]);
 if(!url)return <div className="teacher-media-request-preview teacher-media-request-loading">Загрузка предпросмотра…</div>;
 return <div className="teacher-media-request-preview">{request.kind==="image"?<img src={url} alt={request.name} loading="lazy" decoding="async"/>:usesEmbeddedPdf()?<Suspense fallback={<span>Загрузка PDF…</span>}><PdfPageCanvas src={url} title={request.name} maxPixels={250000}/></Suspense>:<iframe src={`${url}#page=1&toolbar=0`} title={request.name}/>}</div>;
}

const Media = memo(function Media({ item, boardId, selected, autoFitEnabled, onAutoFit, canAutoFitNow, rollbackAsset }: {
  item: Item; boardId: string; selected: boolean; autoFitEnabled: boolean;
  onAutoFit: (id:string,crop:Item["imageCrop"],sourceAspect:number,assetId?:string)=>void;
  canAutoFitNow?:()=>boolean;
  rollbackAsset?:LegacyRollbackEditor["readAsset"];
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const measuredSource = useRef("");
  const [nearViewport, setNearViewport] = useState(false);
  const [loadedSource,setLoadedSource]=useState<{key:string;url:string}|null>(null);
  const sourceKey=JSON.stringify([boardId,item.assetId,item.kind]);
  const src=nearViewport&&loadedSource?.key===sourceKey?loadedSource.url:"";

  useEffect(() => {
    const node = hostRef.current;
    if (!node) return;
    if (!("IntersectionObserver" in window)) {
      setNearViewport(true);
      return;
    }
    // PDF iframes create full browser PDF renderers. Unmount them when out
    // of view so a board with a few documents does not keep all pages alive.
    const observer = new IntersectionObserver((entries) => {
      const visible = entries.some((entry) => entry.isIntersecting);
      setNearViewport(current => current === visible ? current : visible);
    }, { root: null, rootMargin: item.kind === "pdf" ? "120px" : "400px" });
    observer.observe(node);
    return () => observer.disconnect();
  }, [item.kind]);

  useEffect(() => {
    let lease:ReturnType<typeof retainAssetObjectUrl>|undefined;
    const controller=new AbortController();
    let alive = true;
    setLoadedSource(null);
    if (!nearViewport || !item.assetId) return;
    void (rollbackAsset?rollbackAsset(item.assetId,controller.signal):item.kind === "image" ? getDisplayAsset(item.assetId, boardId, controller.signal) : getAsset(item.assetId, boardId)).then((blob) => {
      if (!blob || !alive) return;
      lease=retainAssetObjectUrl(blob);
      setLoadedSource({key:sourceKey,url:lease.url});
    }).catch(() => {});
    return () => {
      alive = false;controller.abort();
      lease?.release();
    };
  }, [nearViewport, item.assetId, item.kind, boardId, sourceKey, rollbackAsset]);

  // Existing boards can contain images that predate proportional insertion.
  // Correct their source aspect or substantial intrinsic white margins the
  // first time the owner selects them. Leave original asset pixels untouched.
  useEffect(()=>{
    if(!selected||!autoFitEnabled||item.kind!=="image"||item.imageCrop||!src)return;
    const image=hostRef.current?.querySelector<HTMLImageElement>(".media-image");
    if(!image)return;
    const key=(item.assetId??item.id)+":"+src;
    if(measuredSource.current===key)return;
    let retry=0,attempts=0;
    const measure=()=>{
      if(!image.complete||!image.naturalWidth||!image.naturalHeight)return;
      // Selection may start a drag. Measure only after the gesture retires.
      if(canAutoFitNow&&!canAutoFitNow()){
        // Offline or long gesture: leave the image untouched until reselected.
        if(++attempts<=20)retry=window.setTimeout(measure,150);
        return;
      }
      measuredSource.current=key;
      onAutoFit(item.id,detectImageContentCropFromElement(image)??undefined,
        image.naturalWidth/image.naturalHeight,item.assetId);
    };
    if(image.complete&&image.naturalWidth)measure();
    else image.addEventListener("load",measure,{once:true});
    return()=>{clearTimeout(retry);image.removeEventListener("load",measure)};
  },[selected,autoFitEnabled,item.id,item.assetId,item.kind,item.imageCrop,src,onAutoFit,canAutoFitNow]);

  const crop=item.kind==="image"?item.imageCrop:undefined;
  const imageStyle:CSSProperties=crop?{
    position:"absolute",objectFit:"fill",
    width:`${100/crop.width}%`,height:`${100/crop.height}%`,
    left:`${-100*crop.x/crop.width}%`,top:`${-100*crop.y/crop.height}%`
  }:{objectFit:"fill"};
  return <div ref={hostRef} className="media-host">
    {!nearViewport
      ? <div className="media-missing">Вложение</div>
      : !src
        ? <div className="media-missing">Загрузка…</div>
        : item.kind === "image"
          ? <img className="media-image" style={imageStyle} src={src} alt={item.name??"Изображение"} loading="lazy" decoding="async"/>
          : (rollbackAsset||usesEmbeddedPdf())
            ? <Suspense fallback={<div className="media-missing">Загрузка PDF…</div>}><PdfPageCanvas src={src} page={item.pdfPage??1} title={item.name}/></Suspense>
            : <iframe
              key={`${item.assetId}-${item.pdfPage ?? 1}`}
              className="media-pdf"
              src={`${src}#page=${Math.max(1, item.pdfPage ?? 1)}&view=FitH&toolbar=0&navpanes=0&scrollbar=0`}
              title={item.name ?? "PDF"}
              loading="lazy"
            />}
  </div>;
}, (previous, next) =>
  previous.boardId === next.boardId &&
  previous.rollbackAsset===next.rollbackAsset &&
  previous.selected===next.selected &&
  previous.autoFitEnabled===next.autoFitEnabled &&
  previous.item.assetId === next.item.assetId &&
  previous.item.kind === next.item.kind &&
  previous.item.name === next.item.name &&
  previous.item.imageCrop?.x === next.item.imageCrop?.x &&
  previous.item.imageCrop?.y === next.item.imageCrop?.y &&
  previous.item.imageCrop?.width === next.item.imageCrop?.width &&
  previous.item.imageCrop?.height === next.item.imageCrop?.height &&
  previous.item.pdfPage === next.item.pdfPage
);
type CropRect = { x: number; y: number; width: number; height: number };
type CropOrigin = {assetId?:string;crop:CropRect};
type CropHandle = "move" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w" | "nw";

function InlineImageCrop({ item, boardId, onApply, registerApply, rollbackAsset }: {
  item: Item; boardId: string; rollbackAsset?:LegacyRollbackEditor["readAsset"];
  onApply: (crop: CropRect, origin:CropOrigin) => Promise<void> | void;
  registerApply: (apply: (() => Promise<void>) | null) => void;
}) {
  // This editor always works in ORIGINAL image coordinates, even after multiple
  // crops. The hidden pixels remain inside the original asset, not deleted.
  const original=item.imageCrop??{x:0,y:0,width:1,height:1};
  // Capture the source pixels and intended initial crop for this editor, not
  // the latest prop after a peer revision. An untouched close is not an edit.
  const origin=useRef<CropOrigin>({assetId:item.assetId,crop:{...original}});
  const [src,setSrc]=useState("");
  const [crop,setCrop]=useState<CropRect>(()=>({...original}));
  const dragRef=useRef<{mode:CropHandle;startX:number;startY:number;crop:CropRect;box:DOMRect}|null>(null);
  useEffect(()=>{
    let url="",alive=true;
    const controller=new AbortController();
    if(!item.assetId)return;
    void (rollbackAsset?rollbackAsset(item.assetId,controller.signal):getAsset(item.assetId,boardId)).then(blob=>{
      if(!blob||!alive)return;
      url=URL.createObjectURL(blob);
      setSrc(url);
    }).catch(()=>{});
    return ()=>{alive=false;controller.abort();if(url)URL.revokeObjectURL(url)};
  },[item.assetId,boardId,rollbackAsset]);
  const begin=(mode:CropHandle)=>(event:React.PointerEvent<HTMLElement>)=>{
    const box=event.currentTarget.closest<HTMLElement>(".inline-image-crop")?.getBoundingClientRect();
    if(!box)return;
    event.preventDefault();event.stopPropagation();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current={mode,startX:event.clientX,startY:event.clientY,crop:{...crop},box};
  };
  const moveCrop=(event:React.PointerEvent<HTMLElement>)=>{
    const drag=dragRef.current;if(!drag)return;
    event.preventDefault();event.stopPropagation();
    const dx=(event.clientX-drag.startX)/Math.max(1,drag.box.width);
    const dy=(event.clientY-drag.startY)/Math.max(1,drag.box.height);
    const min=Math.min(.16,Math.max(.035,28/Math.max(80,Math.min(drag.box.width,drag.box.height))));
    let {x,y,width,height}=drag.crop;
    if(drag.mode==="move"){
      x=Math.max(0,Math.min(1-width,x+dx));
      y=Math.max(0,Math.min(1-height,y+dy));
    }else{
      let left=x,top=y,right=x+width,bottom=y+height;
      if(drag.mode.includes("w"))left=Math.max(0,Math.min(right-min,left+dx));
      if(drag.mode.includes("e"))right=Math.min(1,Math.max(left+min,right+dx));
      if(drag.mode.includes("n"))top=Math.max(0,Math.min(bottom-min,top+dy));
      if(drag.mode.includes("s"))bottom=Math.min(1,Math.max(top+min,bottom+dy));
      x=left;y=top;width=right-left;height=bottom-top;
    }
    setCrop({x,y,width,height});
  };
  const finish=(event:React.PointerEvent<HTMLElement>)=>{
    event.stopPropagation();dragRef.current=null;
  };
  const apply=async()=>{if(src)await onApply(crop,origin.current)};
  useEffect(()=>{registerApply(apply);return()=>registerApply(null)},[crop,src,item.assetId]);
  const shadeTop={left:0,top:0,width:"100%",height:`${crop.y*100}%`};
  const shadeBottom={left:0,top:`${(crop.y+crop.height)*100}%`,width:"100%",bottom:0};
  const shadeLeft={left:0,top:`${crop.y*100}%`,width:`${crop.x*100}%`,height:`${crop.height*100}%`};
  const shadeRight={left:`${(crop.x+crop.width)*100}%`,top:`${crop.y*100}%`,right:0,height:`${crop.height*100}%`};
  // Restoring the full image bounds allows moving ANY edge back out again.
  // Percentages position the original under the CURRENT cropped board object.
  const originalBounds:CSSProperties={
    left:`${-100*original.x/original.width}%`,
    top:`${-100*original.y/original.height}%`,
    width:`${100/original.width}%`,
    height:`${100/original.height}%`
  };
  return <div className="inline-image-crop" style={originalBounds}
    onPointerDown={e=>{e.preventDefault();e.stopPropagation()}}
    onPointerMove={moveCrop} onPointerUp={finish} onPointerCancel={finish}>
    {src?<img className="inline-image-crop-preview" src={src} alt="" draggable={false}/>:<div className="inline-image-crop-loading">Загрузка оригинала…</div>}
    <div className="inline-crop-shade" style={shadeTop}/>
    <div className="inline-crop-shade" style={shadeBottom}/>
    <div className="inline-crop-shade" style={shadeLeft}/>
    <div className="inline-crop-shade" style={shadeRight}/>
    <div className="inline-crop-frame" style={{
      left:`${crop.x*100}%`,top:`${crop.y*100}%`,
      width:`${crop.width*100}%`,height:`${crop.height*100}%`
    }} onPointerDown={begin("move")}>
      {(["nw","n","ne","e","se","s","sw","w"] as const).map(handle=>
        <button key={handle} type="button" className={`inline-crop-handle ${handle}`}
          aria-label="Изменить область обрезки" onPointerDown={begin(handle)}/>)}
    </div>
  </div>;
}


const FORMULA_SYMBOLS: Record<string, string> = {
  alpha: "α", beta: "β", gamma: "γ", delta: "δ", epsilon: "ε", theta: "θ", lambda: "λ", mu: "μ", pi: "π", rho: "ρ", sigma: "σ", phi: "φ", omega: "ω",
  Gamma: "Γ", Delta: "Δ", Theta: "Θ", Lambda: "Λ", Sigma: "Σ", Phi: "Φ", Omega: "Ω",
  times: "×", cdot: "·", div: "÷", pm: "±", mp: "∓", neq: "≠", approx: "≈", le: "≤", ge: "≥", in: "∈", notin: "∉",
  infty: "∞", infinity: "∞", to: "→", rightarrow: "→", leftarrow: "←", leftrightarrow: "↔", implies: "⇒", iff: "⇔",
  sum: "∑", prod: "∏", int: "∫", partial: "∂", nabla: "∇", forall: "∀", exists: "∃", degree: "°", ldots: "…", ellipsis: "…",
  perp: "⟂", parallel: "∥", cup: "∪", cap: "∩", subset: "⊂", supset: "⊃", subseteq: "⊆", supseteq: "⊇", emptyset: "∅",
};
const FORMULA_FUNCTIONS = new Set(["sin", "cos", "tan", "cot", "log", "ln", "lim", "max", "min", "exp", "arcsin", "arccos", "arctan"]);

type FormulaPaletteTab = "basic" | "greek" | "relations" | "functions" | "geometry" | "templates";
type FormulaPaletteItem = { label: string; snippet: string; title?: string };
const FORMULA_PALETTES: Record<FormulaPaletteTab, FormulaPaletteItem[]> = {
  basic: [
    { label: "a⁄b", snippet: "\\frac{⟦a⟧}{b}", title: "Дробь" },
    { label: "√x", snippet: "\\sqrt{⟦x⟧}", title: "Квадратный корень" },
    { label: "ⁿ√x", snippet: "\\sqrt[n]{⟦x⟧}", title: "Корень n-й степени" },
    { label: "x²", snippet: "x^{⟦2⟧}", title: "Степень" },
    { label: "xᵢ", snippet: "x_{⟦i⟧}", title: "Нижний индекс" },
    { label: "±", snippet: "\\pm " }, { label: "×", snippet: "\\times " }, { label: "·", snippet: "\\cdot " },
    { label: "∞", snippet: "\\infty " }, { label: "→", snippet: "\\to " },
    { label: "⃗a", snippet: "\\vec{⟦a⟧}", title: "Вектор" }, { label: "ā", snippet: "\\overline{⟦a⟧}", title: "Черта сверху" }, { label: "|x|", snippet: "\\abs{⟦x⟧}", title: "Модуль" }, { label: "(n k)", snippet: "\\binom{⟦n⟧}{k}", title: "Биномиальный коэффициент" },
  ],
  greek: [
    "alpha","beta","gamma","delta","epsilon","theta","lambda","mu","pi","rho","sigma","phi","omega","Delta","Sigma","Omega",
  ].map((name) => ({ label: FORMULA_SYMBOLS[name], snippet: `\\${name} `, title: `\\${name}` })),
  relations: [
    ["=", " = "], ["≠", " \\neq "], ["≈", " \\approx "], ["≤", " \\le "], ["≥", " \\ge "], ["∈", " \\in "], ["∉", " \\notin "],
    ["⊂", " \\subset "], ["⊆", " \\subseteq "], ["∪", " \\cup "], ["∩", " \\cap "], ["∥", " \\parallel "], ["⟂", " \\perp "],
    ["⇒", " \\implies "], ["⇔", " \\iff "], ["↔", " \\leftrightarrow "],
  ].map(([label, snippet]) => ({ label, snippet })),
  functions: [
    { label: "sin", snippet: "\\sin(⟦x⟧)" }, { label: "cos", snippet: "\\cos(⟦x⟧)" }, { label: "tan", snippet: "\\tan(⟦x⟧)" },
    { label: "ln", snippet: "\\ln(⟦x⟧)" }, { label: "log", snippet: "\\log_{a}(⟦x⟧)" },
    { label: "Σ", snippet: "\\sum_{i=1}^{n} ⟦a_i⟧" }, { label: "∫", snippet: "\\int_{a}^{b} ⟦f(x)⟧ \\, dx" },
    { label: "lim", snippet: "\\lim_{x\\to a} ⟦f(x)⟧" }, { label: "d/dx", snippet: "\\frac{d}{dx}⟦f(x)⟧" }, { label: "∂", snippet: "\\frac{\\partial ⟦f⟧}{\\partial x}" },
  ],
  geometry: [
    { label: "∠", snippet: "\\angle " }, { label: "△", snippet: "\\triangle " }, { label: "°", snippet: "^{\\circ}" },
    { label: "∥", snippet: "\\parallel " }, { label: "⟂", snippet: "\\perp " },
    { label: "AB⃗", snippet: "\\vec{⟦AB⟧}" }, { label: "|AB|", snippet: "\\abs{⟦AB⟧}" },
    { label: "AB̅", snippet: "\\overline{⟦AB⟧}" }, { label: "πr²", snippet: "S = \\pi r^2" },
  ],
  templates: [
    { label: "Пифагор", snippet: "a^2 + b^2 = c^2" },
    { label: "Квадратное", snippet: "x = \\frac{-b \\pm \\sqrt{b^2 - 4ac}}{2a}" },
    { label: "Окружность", snippet: "(x-a)^2 + (y-b)^2 = r^2" },
    { label: "Ньютон", snippet: "F = ma" },
    { label: "Эйнштейн", snippet: "E = mc^2" },
    { label: "Производная", snippet: "f'(x) = \\lim_{h\\to 0} \\frac{f(x+h)-f(x)}{h}" },
    { label: "Интеграл", snippet: "\\int_{a}^{b} f(x) \\, dx" },
    { label: "Сумма", snippet: "\\sum_{i=1}^{n} a_i" },
  ],
};

function formulaSyntaxIssue(text: string) {
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") { while (i + 1 < text.length && /[A-Za-z]/.test(text[i + 1])) i++; continue; }
    if (ch === "{") depth++;
    if (ch === "}") { depth--; if (depth < 0) return "Лишняя закрывающая фигурная скобка"; }
  }
  return depth ? `Не закрыто фигурных скобок: ${depth}` : "";
}

function formulaToPlainText(text: string) {
  let value = text;
  for (let pass = 0; pass < 5; pass++) {
    value = value.replace(/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, "($1)/($2)");
    value = value.replace(/\\sqrt(?:\[([^\]]+)\])?\{([^{}]*)\}/g, (_, index, body) => `${index ? index : ""}√(${body})`);
    value = value.replace(/\\(?:vec|overline|text)\{([^{}]*)\}/g, "$1");
  }
  value = value.replace(/\\([A-Za-z]+)/g, (_, name) => FORMULA_SYMBOLS[name] ?? (FORMULA_FUNCTIONS.has(name) ? name : `\\${name}`));
  return value.replace(/[{}]/g, "").replace(/\\,/g, " ").replace(/\\quad/g, "  ");
}

function FormulaView({ text, fontSize = 28, color = "#20242c" }: { text: string; fontSize?: number; color?: string }) {
  const source = text || "Формула";
  let cursor = 0;
  let keyIndex = 0;
  const key = (prefix = "f") => `${prefix}-${keyIndex++}`;

  function parseSequence(stop?: string): any[] {
    const nodes: any[] = [];
    while (cursor < source.length && (!stop || source[cursor] !== stop)) nodes.push(parseAtom());
    if (stop && source[cursor] === stop) cursor++;
    return nodes;
  }
  function parseGroup(): any[] {
    if (source[cursor] !== "{") return [parseBase()];
    cursor++;
    return parseSequence("}");
  }
  function parseBracket(): any[] | null {
    if (source[cursor] !== "[") return null;
    cursor++;
    return parseSequence("]");
  }
  function parseCommand(): any {
    cursor++;
    let name = "";
    while (cursor < source.length && /[A-Za-z]/.test(source[cursor])) name += source[cursor++];
    if (!name && cursor < source.length) name = source[cursor++];
    if (name === "frac") {
      const numerator = parseGroup(), denominator = parseGroup();
      return <span key={key("frac")} className="formula-frac"><span className="formula-frac-num">{numerator}</span><span className="formula-frac-den">{denominator}</span></span>;
    }
    if (name === "sqrt") {
      const index = parseBracket(), body = parseGroup();
      return <span key={key("root")} className="formula-root">{index && <span className="formula-root-index">{index}</span>}<span className="formula-root-sign">√</span><span className="formula-root-body">{body}</span></span>;
    }
    if (name === "text") return <span key={key("text")} className="formula-upright">{parseGroup()}</span>;
    if (name === "vec") return <span key={key("vec")} className="formula-vector">{parseGroup()}</span>;
    if (name === "overline") return <span key={key("bar")} className="formula-overline">{parseGroup()}</span>;
    if (name === "abs") return <span key={key("abs")} className="formula-absolute">|{parseGroup()}|</span>;
    if (name === "binom") { const top = parseGroup(), bottom = parseGroup(); return <span key={key("binom")} className="formula-binom"><span>(</span><span className="formula-binom-stack"><span>{top}</span><span>{bottom}</span></span><span>)</span></span>; }
    if (name === "left" || name === "right") return "";
    if (name === ",") return <span key={key("space")} className="formula-thin-space" />;
    if (name === ";") return <span key={key("space")} className="formula-med-space" />;
    if (name === "quad") return <span key={key("space")} className="formula-quad-space" />;
    if (FORMULA_FUNCTIONS.has(name)) return <span key={key("fn")} className="formula-upright formula-function">{name}</span>;
    if (FORMULA_SYMBOLS[name]) return <span key={key("sym")}>{FORMULA_SYMBOLS[name]}</span>;
    return <span key={key("unknown")} className="formula-unknown">{`\\${name}`}</span>;
  }
  function parseBase(): any {
    if (cursor >= source.length) return "";
    const ch = source[cursor];
    if (ch === "{") { cursor++; return <span key={key("group")} className="formula-group">{parseSequence("}")}</span>; }
    if (ch === "\\") return parseCommand();
    cursor++;
    if (ch === "\n") return <br key={key("br")} />;
    return ch;
  }
  function parseScript(): any[] {
    if (source[cursor] === "{") return parseGroup();
    return [parseBase()];
  }
  function parseAtom(): any {
    const base = parseBase();
    let sup: any[] | null = null, sub: any[] | null = null;
    while (cursor < source.length && (source[cursor] === "^" || source[cursor] === "_")) {
      const marker = source[cursor++];
      const content = parseScript();
      if (marker === "^") sup = content; else sub = content;
    }
    if (!sup && !sub) return <span key={key("atom")} className="formula-atom">{base}</span>;
    return <span key={key("scripted")} className="formula-scripted"><span className="formula-base">{base}</span><span className="formula-script-stack">{sup && <sup>{sup}</sup>}{sub && <sub>{sub}</sub>}</span></span>;
  }

  return <div className="formula-view" style={{ fontSize, color }}>{parseSequence()}</div>;
}

function prettyGraphEquation(expression:string):string{
  const plain=expression.replace(/^y\s*=\s*/i,"").trim();
  return "y = "+plain.replace(/\^([0-9]+)/g,(_,digits:string)=>digits.replace(/[0-9]/g,d=>"⁰¹²³⁴⁵⁶⁷⁸⁹"[Number(d)]))
    .replace(/(\d|\))\s*\*\s*(x|\()/g,"$1$2")
    .replace(/x\s*\*\s*(x|\()/g,"x$1")
    .replace(/\*/g,"·").replace(/\s*([+-])\s*/g," $1 ").replace(/\s+/g," ").trim();
}

function GraphView({ item, onPointMove, onPointMoveEnd, onAddPoint, onPickPoint, onCreateAndPickPoint, pickedPoints, onCloseFreePolygon, onRemovePoint, onRotate, onRayChange, onGridChange, onSnapChange, onPlaneZoom, onPeriodicChange, onPeriodicLayoutChange, onSchoolDiagramChange, studentMode=false, onLabBenchChange, onMatchingSize, onOpenEditor, onToggleConstruction, constructionActive=false, suspendPeriodicWindows, onPhysicalPartMove, onPhysicalPartPreview, physicalPreviews }: {
  physicalPreviews?:import("./inkPhysicalPreview").PhysicalPreviews;
  item: Item;
  onPointMove?: (index:number,x:number,y:number)=>void;
  onPointMoveEnd?: (index:number,x:number,y:number)=>void;
  onAddPoint?: (x:number,y:number)=>void;
  onPickPoint?: (index:number)=>void;
  onCreateAndPickPoint?: (x:number,y:number)=>void;
  pickedPoints?: readonly number[];
  onCloseFreePolygon?: ()=>void;
  onRemovePoint?: (index:number)=>void;
  onRotate?: (rotationX:number,rotationY:number)=>void;
  onRayChange?: (x:number,y:number)=>void;
  onGridChange?: (enabled:boolean)=>void;
  onSnapChange?: (enabled:boolean)=>void;
  onPlaneZoom?: (factor:number)=>void;
  onPeriodicChange?: (selected:number[])=>void;
  onPeriodicLayoutChange?: (layout:"school"|"long")=>void;
  onSchoolDiagramChange?: (diagram:import("./lektrusSchoolDiagramModel").SchoolDiagram)=>void;
  studentMode?:boolean;
  onLabBenchChange?: (bench:LabBench,simulationOnly?:boolean)=>void;
  onMatchingSize?: (width:number,height:number)=>void;
  onOpenEditor?: ()=>void;
  onToggleConstruction?: ()=>void;
  constructionActive?: boolean;
  suspendPeriodicWindows?: boolean;
  onPhysicalPartMove?: (target:PhysicalTarget,position:{x:number;y:number})=>void;
  onPhysicalPartPreview?: (target:PhysicalTarget,position:{x:number;y:number})=>void;
}) {
  const [liveSpin,setLiveSpin]=useState<[number,number]|null>(null);
  const curveClipId=`graph-curve-clip-${useId()}`;
  const evaluateCurve=useMemo(()=>compileGraphExpression(item.graphExpression??""),[item.graphExpression]);
  const [liveRay,setLiveRay]=useState<{x:number;y:number}|null>(null);
  const [liveVertex,setLiveVertex]=useState<{index:number;x:number;y:number;coordinateOrigin?:readonly CoordinatePoint[]}|null>(null);
  const freeTap=useRef<{id:number;x:number;y:number;cancelled:boolean}|null>(null);
  const freeContacts=useRef(new Set<number>());
  const freePointGesture=useRef<{cancel:()=>void}|null>(null);
  // A virtualized/deleted graph can disappear before pointerup. Release
  // window listeners without committing a stale edit from its old closure.
  const graphPointerCleanup=useRef<(()=>void)|null>(null);
  useEffect(()=>()=>{graphPointerCleanup.current?.();},[]);
  const selectionTap=useRef<{id:number;x:number;y:number;index:number|null;cancelled:boolean}|null>(null);
  const editBlankTap=useRef<{id:number;x:number;y:number;cancelled:boolean}|null>(null);
  const selectionContacts=useRef(new Set<number>());
  const pointDoubleTap=useRef<{index:number;clock:TouchTapClock;x:number;y:number}|null>(null);
  const ignoreNativeDoubleClickUntil=useRef(0);
  if(item.scienceMechanics||item.scienceOptics||item.scienceCircuit)
    return <LektrusPhysicalBoardView item={item} physicalPreviews={physicalPreviews} editable={!!onPhysicalPartMove}
      onOpenEditor={onOpenEditor} onMoveEnd={onPhysicalPartMove} onMovePreview={onPhysicalPartPreview}/>;
  const orbitX=liveSpin?.[0]??item.graphRotationX??25;
  const orbitY=liveSpin?.[1]??item.graphRotationY??-35;
  const solid=isSolidFigure(item.graphFigureId);
  const solidEdges=solid&&item.graphFigureId!=="sphere"?projectSolidEdges(item,orbitX,orbitY):[];
  const rayFigure=item.graphFigureId==="ray";

  // A legacy or partially synchronized board may contain objects instead of arrays.
  // Normalize before rendering so a damaged construction cannot crash the entire board.
  item = {...item,
    graphPoints: Array.isArray(item.graphPoints) ? item.graphPoints.filter(p=>p && typeof p.x==="number" && typeof p.y==="number") : [],
    graphPolygons: Array.isArray(item.graphPolygons) ? item.graphPolygons.filter(p=>p && Array.isArray(p.points)) : [],
    graphSegments: Array.isArray(item.graphSegments) ? item.graphSegments.filter(Boolean) : [],
    graphAngles: Array.isArray(item.graphAngles) ? item.graphAngles.filter(Boolean) : [],
    graphCircles: Array.isArray(item.graphCircles) ? item.graphCircles.filter(Boolean) : [],
    graphMidpoints: Array.isArray(item.graphMidpoints) ? item.graphMidpoints.filter(Boolean) : [],
    graphTriangleLines: Array.isArray(item.graphTriangleLines) ? item.graphTriangleLines.filter(v=>v==="median"||v==="altitude"||v==="bisector") : [],
    graphGivenSides: Array.isArray(item.graphGivenSides) ? item.graphGivenSides : [],
    graphGivenAngles: Array.isArray(item.graphGivenAngles) ? item.graphGivenAngles : []
  };
  if(liveVertex&&onPointMoveEnd){
    const index=liveVertex.coordinateOrigin?resolveCoordinatePointIndex(item.graphPoints??[],liveVertex.coordinateOrigin,liveVertex.index):liveVertex.index;
    if(index>=0){
      const moved=moveGeometryVertex({
        points:item.graphPoints??[],constraints:item.graphConstraints??[],
        xMin:item.graphXMin,xMax:item.graphXMax,yMin:item.graphYMin,yMax:item.graphYMax
      },index,liveVertex.x,liveVertex.y);
      item={...item,graphPoints:moved.points};
    }
  }
  if(item.graphFigureId==="lektrus-chart")return <LektrusDataChartView item={item}/>;
  if(isSchoolDiagramId(item.graphFigureId)&&isSchoolDiagram(item.schoolDiagram))
    return <div className="graph-view lektrus-school-on-board"><LektrusSchoolDiagramView diagram={item.schoolDiagram} onChange={onSchoolDiagramChange} studentMode={studentMode} onMatchingSize={onMatchingSize}/></div>;
  if(item.graphFigureId?.startsWith("chem-organic-"))return <div className="graph-view lektrus-organic-on-board"><LektrusOrganicView item={item}/></div>;
  if(isChemicalIllustration(item))return <div className="graph-view lektrus-chemical-illustration">
    <LektrusChemistryIllustration item={item} onBenchChange={onLabBenchChange} onOpenEditor={onOpenEditor}/>
  </div>;
  const expression = item.graphExpression?.trim() ?? "";
  const purpose = item.graphPurpose ?? (item.graphCircles?.length ? "unit-circle" : item.graphPolygons?.length ? "geometry" : expression ? "function" : "coordinates");
  const title = item.text?.trim() || (purpose === "unit-circle" ? "Единичная окружность" : purpose === "geometry" ? "Геометрическое построение" : purpose === "coordinates" ? "Координатная плоскость" : "График функции");
  const xMin = item.graphXMin ?? -10, xMax = item.graphXMax ?? 10, yMin = item.graphYMin ?? -10, yMax = item.graphYMax ?? 10;
  const planeViewport=isCoordinatePlane(item)?coordinatePlaneViewport(item):null;
  const W = planeViewport?.width??600, H = planeViewport?.height??360;
  const axisLabelFont=planeViewport?planeAxisLabelFont(item.graphAxisLabelScale):10;
  const axisLabelStyle=planeViewport?{
    fontSize:axisLabelFont,fontWeight:650,fill:"#182334",stroke:"#ffffff",
    strokeWidth:axisLabelFont*.14,strokeLinejoin:"round" as const,paintOrder:"stroke"
  }:undefined;
  // Omit edge labels rather than clamping several digits onto the same pixel.
  const axisLabelHalfWidth=(value:number)=>planeLabelHalfWidth(value,axisLabelFont);
  const clampLabel=(value:number,low:number,high:number)=>Math.max(low,Math.min(Math.max(low,high),value));
  // Keep controls pinned to the upper-right edge of the variable-size plane.
  // Only exceptionally small planes need smaller controls to avoid clipping.
  const planeControlsScale=planeViewport?Math.min(1,W/170,H/44):1;
  const diagramControlsTransform=(offset:number)=>planeViewport?
    `translate(${W-offset*planeControlsScale} ${11*planeControlsScale}) scale(${planeControlsScale})`:
    `translate(${600-offset} 11)`;
  // A single unit scale on both axes keeps circles circular and geometry measurable.
  const scale = Math.min(W / Math.max(.01,xMax-xMin), H / Math.max(.01,yMax-yMin));
  const cx = (xMin+xMax)/2, cy = (yMin+yMax)/2;
  const sx = (x:number) => W/2+(x-cx)*scale, sy = (y:number) => H/2-(y-cy)*scale;
  const ux = (p:number) => cx+(p-W/2)/scale, uy = (p:number) => cy-(p-H/2)/scale;
  const step = Math.max(.1,item.graphGridStep ?? 1);
  const values = (a:number,b:number) => { const spacing=step*Math.max(1,Math.ceil((b-a)/(step*90))); const first=Math.ceil(a/spacing)*spacing,count=Math.min(101,Math.max(0,Math.floor((b-first)/spacing)+1));return Array.from({length:count},(_,i)=>Number((first+i*spacing).toFixed(6))); };
  const motionAxes=isPhysicsMotionGraph(item.graphFigureId);
  const motionXTicks=motionAxes?motionAxisTicks(xMin,xMax,7):null;
  const motionYTicks=motionAxes?motionAxisTicks(yMin,yMax,5):null;
  const planeLayout=planeViewport?planeAxisLayout({xMin,xMax,yMin,yMax},scale,step,axisLabelFont,item.graphAxisLabelStep):null;
  const gridX = planeLayout?.xGrid??motionXTicks?.grid??values(xMin,xMax), gridY = planeLayout?.yGrid??motionYTicks?.grid??values(yMin,yMax);
  const xLabelY=clampLabel(sy(0)+axisLabelFont+3,axisLabelFont,H-4);
  const yLabelX=(value:number)=>clampLabel(sx(0)+6,3,W-2*axisLabelHalfWidth(value)-3);
  const planeXTicks=planeLayout?.xLabels
    .filter(value=>sx(value)-axisLabelHalfWidth(value)>=2&&sx(value)+axisLabelHalfWidth(value)<=W-2)??null;
  const planeYTicks=planeLayout?.yLabels
    .filter(value=>sy(value)>=axisLabelFont*2+5&&sy(value)<=H-axisLabelFont/2-2)??null;
  const majorMotionX=new Set(motionXTicks?.labels??[]);
  const majorMotionY=new Set(motionYTicks?.labels??[]);
  const gp = (solid?projectSolid(item,orbitX,orbitY):(item.graphPoints??[])).map((p,i)=>purpose==="number-line"?{...p,y:0}:rayFigure&&i===1&&liveRay?{...p,...liveRay}:p);
  const intervalEnds=purpose==="number-line"&&gp.length>=2?[gp[0],gp[1]].sort((p,q)=>p.x-q.x):null;
  const closingVertex=item.graphFigureId==="free"&&onCloseFreePolygon?
    freeSketchClosingIndex({
      figureId:"free",points:item.graphPoints??[],segments:item.graphSegments??[],
      polygons:item.graphPolygons??[],circles:item.graphCircles??[]
    }):null;
  const axes = item.graphAxisMode ?? "both";
  const hasX = axes === "both" || axes === "x", hasY = axes === "both" || axes === "y";
  const point = (index:number) => gp[index];
  const distance = (a:{x:number;y:number},b:{x:number;y:number}) => Math.hypot(a.x-b.x,a.y-b.y);
  const curvePath=purpose==="function"&&item.graphShowCurve!==false&&evaluateCurve?graphCurvePath(evaluateCurve,xMin,xMax,yMin,yMax,sx,sy):"";
  const coord = (clientX:number,clientY:number,svg:SVGSVGElement,pointIndex=-1) => {
    if(isCoordinatePointGraph(item)){
      const local=planePointFromClient(item,svg,{x:clientX,y:clientY});
      if(local)return local;
    }
    const r=svg.getBoundingClientRect(),factor=Math.min(r.width/W,r.height/H)||1;
    const left=r.left+(r.width-W*factor)/2,top=r.top+(r.height-H*factor)/2;
    let x=ux((clientX-left)/factor),y=uy((clientY-top)/factor);
    if(graphPointSnapEnabled(item)&&purpose!=="unit-circle"){x=Math.round(x/step)*step;y=Math.round(y/step)*step}
    if(purpose==="geometry"&&item.graphMagneticSnap!==false&&pointIndex>=0){
      const aligned=magneticGeometrySnap(item.graphPoints??[],pointIndex,x,y,12/scale);
      x=aligned.x;y=aligned.y;
    }
    return {x:Number(x.toFixed(4)),y:purpose==="number-line"?0:Number(y.toFixed(4))};

  };
  const beginOrbit=(e:PE<SVGGElement>)=>{
    if(!onRotate||e.button!==0||!e.isPrimary||graphPointerCleanup.current)return;
    e.preventDefault();e.stopPropagation();
    const pointer=e.pointerId;
    const start={x:e.clientX,y:e.clientY,rx:orbitX,ry:orbitY};
    let value:[number,number]=[orbitX,orbitY];
    const move=(ev:PointerEvent)=>{
      if(ev.pointerId!==pointer)return;
      value=[Math.max(-85,Math.min(85,start.rx-(ev.clientY-start.y)*.6)),
        ((start.ry+(ev.clientX-start.x)*.65+540)%360)-180];
      setLiveSpin(value);
    };
    const cleanup=()=>{
      window.removeEventListener("pointermove",move);
      window.removeEventListener("pointerup",done);
      window.removeEventListener("pointercancel",cancel);
      window.removeEventListener("blur",blur);
      if(graphPointerCleanup.current===cleanup)graphPointerCleanup.current=null;
    };
    const done=(ev:PointerEvent)=>{
      if(ev.pointerId!==pointer)return;
      cleanup();setLiveSpin(null);onRotate(value[0],value[1]);
    };
    const blur=()=>{cleanup();setLiveSpin(null);};
    const cancel=(ev:PointerEvent)=>{if(ev.pointerId===pointer)blur();};
    graphPointerCleanup.current=cleanup;
    window.addEventListener("pointermove",move);
    window.addEventListener("pointerup",done);
    window.addEventListener("pointercancel",cancel);
    window.addEventListener("blur",blur);
  };
  const beginRayDrag=(e:PE<SVGLineElement>)=>{
    if(!onRayChange||!gp[0]||e.button!==0||!e.isPrimary||graphPointerCleanup.current)return;
    e.preventDefault();e.stopPropagation();
    const pointer=e.pointerId;
    const svg=e.currentTarget.ownerSVGElement;
    if(!svg)return;
    let aim:{x:number;y:number}|null=null;
    const move=(ev:PointerEvent)=>{
      if(ev.pointerId!==pointer)return;
      const p=coord(ev.clientX,ev.clientY,svg);
      const origin=gp[0];
      const diffX=p.x-origin.x,diffY=p.y-origin.y;
      const distance=Math.hypot(diffX,diffY);
      if(distance<.15)return;
      aim={x:origin.x+diffX/distance*5,y:origin.y+diffY/distance*5};
      setLiveRay(aim);
    };
    const cleanup=()=>{
      window.removeEventListener("pointermove",move);
      window.removeEventListener("pointerup",done);
      window.removeEventListener("pointercancel",cancel);
      window.removeEventListener("blur",blur);
      if(graphPointerCleanup.current===cleanup)graphPointerCleanup.current=null;
    };
    const done=(ev:PointerEvent)=>{
      if(ev.pointerId!==pointer)return;
      cleanup();setLiveRay(null);if(aim)onRayChange(aim.x,aim.y);
    };
    const blur=()=>{cleanup();setLiveRay(null);};
    const cancel=(ev:PointerEvent)=>{if(ev.pointerId===pointer)blur();};
    graphPointerCleanup.current=cleanup;
    window.addEventListener("pointermove",move);
    window.addEventListener("pointerup",done);
    window.addEventListener("pointercancel",cancel);
    window.addEventListener("blur",blur);
  };
  if(item.scienceAtomModel||item.graphFigureId==="chem-atom"){
    return <div className="graph-view lektrus-atom-board-view">
      <LektrusAtomView model={item.scienceAtomModel??defaultAtomModel}/>
    </div>;
  }
  if(item.scienceCircuit||item.graphFigureId?.startsWith("physics-circuit-")){
    return <div className="graph-view lektrus-circuit-board-view">
      <LektrusCircuitView doc={circuitFromLegacyItem(item)}/>
      {onOpenEditor&&<LektrusPhysicsCanvasEditorAction onOpenEditor={onOpenEditor}/>}
    </div>;
  }
  if(item.graphFigureId==="chem-periodic")return <div className="graph-view lektrus-periodic-board-view">
    <LektrusPeriodicBoard selected={item.sciencePeriodicHighlights??[]}
      showNames={item.sciencePeriodicShowNames!==false} layout={item.sciencePeriodicLayout??"school"} onChange={onPeriodicChange} onLayoutChange={onPeriodicLayoutChange} suspended={suspendPeriodicWindows}/>
  </div>;
  const scienceCaptionLayout=item.graphFigureId?.startsWith("physics-")?
    layoutScienceLabels(item.graphPoints??[],item.graphSegments??[],p=>({x:sx(p.x),y:sy(p.y)}),W,H):null;
  const screenPoint=(p:{x:number;y:number})=>({x:sx(p.x),y:sy(p.y)});
  const solidSurfaces=solid?projectSolidSurfaces(item,orbitX,orbitY):[];
  const geometryCaptions=purpose==="geometry"&&!scienceCaptionLayout&&item.graphShowLabels!==false?
    geometryLabelLayout(gp.map(p=>({...screenPoint(p),label:p.label})),
      solid?solidSurfaces.map(f=>f.points.map(screenPoint)):
        (item.graphPolygons??[]).map(poly=>poly.points.map(i=>gp[i]).filter(Boolean).map(screenPoint)),
      solid?solidEdges.map(e=>[screenPoint(e.start),screenPoint(e.end)]):
        (item.graphSegments??[]).filter(e=>gp[e.a]&&gp[e.b]).map(e=>constructionLabelEdge(screenPoint(gp[e.a]),screenPoint(gp[e.b]),e.kind,W,H)),
      W,H,[{left:510,right:590,top:7,bottom:solid?137:40}]):null;
  return <div className={`graph-view graph-purpose-${purpose} ${item.graphFigureId?.startsWith("physics-")||item.graphFigureId?.startsWith("chem-")?"science-graph":""} ${onPointMove?"graph-interactive":""}`}>
    {purpose!=="geometry"&&item.graphFigureId?.startsWith("physics-")&&onOpenEditor&&
      <LektrusPhysicsCanvasEditorAction onOpenEditor={onOpenEditor}/>}
    {purpose==="geometry" ? (onOpenEditor&&
      <div className="lektrus-graph-canvas-actions" data-board-interactive="true">
        <button type="button" className="lektrus-graph-canvas-editor" data-board-interactive="true"
          title="Открыть редактор построения" aria-label="Открыть редактор построения"
          onPointerDown={event=>event.stopPropagation()}
          onPointerUp={event=>event.stopPropagation()}
          onClick={event=>{event.preventDefault();event.stopPropagation();onOpenEditor()}}
          onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}}>
          <LektrusGeometryToolIcon name="editor" size={17}/><span>Редактор</span>
        </button>
        {onToggleConstruction&&<button type="button"
          className="lektrus-graph-canvas-construction" data-board-interactive="true"
          title={constructionActive?"Закрыть инструменты построения":"Построение на чертеже"}
          aria-label={constructionActive?"Закрыть инструменты построения":"Открыть инструменты построения на чертеже"}
          aria-pressed={constructionActive}
          onPointerDown={event=>event.stopPropagation()}
          onPointerUp={event=>event.stopPropagation()}
          onClick={event=>{event.preventDefault();event.stopPropagation();onToggleConstruction()}}
          onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}}>
          <LektrusGeometryToolIcon name="construction" size={21}/>
        </button>}
      </div>) :
      (onOpenEditor&&item.graphFigureId?.startsWith("physics-")?null:<div className="graph-label"><strong>{title}</strong>
        {item.graphFigureId?.startsWith("chem-organic-")&&(()=>{
          const analysis=analyzeOrganicStructure(item);
          return analysis.valid?<small className="lektrus-organic-formula">{analysis.formula}</small>:null;
        })()}{purpose==="number-line"&&intervalEnds&&<small>Промежуток: {item.graphIntervalStartClosed===false?"(":"["}{intervalEnds[0].x}; {intervalEnds[1].x}{item.graphIntervalEndClosed===false?")":"]"}</small>}{purpose==="function"&&expression&&<small className="graph-equation">{prettyGraphEquation(expression)}</small>}
      </div>)}
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" aria-label={title}
      data-board-gesture-owner={onPickPoint||onAddPoint&&!isCoordinatePointGraph(item)?"true":undefined}
      onPointerDownCapture={event=>{
        if((event.target as Element).closest?.(".lektrus-diagram-grid-toggle"))return;
        if(onPickPoint){
          selectionContacts.current.add(event.pointerId);
          if(selectionContacts.current.size>1){
            if(selectionTap.current)selectionTap.current.cancelled=true;
            event.stopPropagation();return;
          }
          const target=event.target as SVGElement;
          if(target.closest?.(".lektrus-diagram-grid-toggle"))return;
          if(event.button!==0)return;
          const box=event.currentTarget.getBoundingClientRect();
          const factor=Math.min(box.width/W,box.height/H)||1;
          const left=box.left+(box.width-W*factor)/2,top=box.top+(box.height-H*factor)/2;
          const px=(event.clientX-left)/factor,py=(event.clientY-top)/factor;
          const radius=(event.pointerType==="touch"?28:18)/factor;
          let nearest:number|null=null,best=radius*radius;
          gp.forEach((p,index)=>{
            if(rayFigure&&index!==0||!Number.isFinite(p.x)||!Number.isFinite(p.y))return;
            const d=(sx(p.x)-px)**2+(sy(p.y)-py)**2;
            if(d<best){best=d;nearest=index;}
          });
          selectionTap.current={id:event.pointerId,x:event.clientX,y:event.clientY,index:nearest,cancelled:false};
          try{event.currentTarget.setPointerCapture(event.pointerId)}catch{/* browser may not support SVG capture */}
          event.stopPropagation();
          return;
        }
        if(onPointMoveEnd&&onAddPoint&&item.graphFigureId!=="free"&&!isCoordinatePointGraph(item)&&event.button===0&&event.isPrimary){
          if((event.target as SVGElement).closest?.(".lektrus-diagram-grid-toggle"))return;
          const box=event.currentTarget.getBoundingClientRect(),factor=Math.min(box.width/W,box.height/H)||1;
          const left=box.left+(box.width-W*factor)/2,top=box.top+(box.height-H*factor)/2;
          const px=(event.clientX-left)/factor,py=(event.clientY-top)/factor;
          const nearest=gp.some(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)&&
            Math.hypot((sx(p.x)-px)*factor,(sy(p.y)-py)*factor)<=(event.pointerType==="touch"?28:18));
          if(!nearest){
            if(event.pointerType!=="mouse")freeContacts.current.add(event.pointerId);
            editBlankTap.current={id:event.pointerId,x:event.clientX,y:event.clientY,cancelled:false};
            try{event.currentTarget.setPointerCapture(event.pointerId)}catch{/* no SVG capture on older browsers */}
            event.preventDefault();event.stopPropagation();return;
          }
        }
        if(!(item.graphFigureId==="free"&&onAddPoint||onPointMoveEnd)||event.pointerType==="mouse")return;
        freeContacts.current.add(event.pointerId);
        if(freeContacts.current.size>1){
          if(editBlankTap.current)editBlankTap.current.cancelled=true;
          if(freeTap.current)freeTap.current.cancelled=true;
          freePointGesture.current?.cancel();
        }
      }}
      onPointerUpCapture={event=>{
        if(editBlankTap.current?.id===event.pointerId){
          const tap=editBlankTap.current;editBlankTap.current=null;
          if(!tap.cancelled&&freeContacts.current.size<=1&&onAddPoint&&
            Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=(event.pointerType==="touch"?15:9)){
            event.preventDefault();event.stopPropagation();
            const q=coord(event.clientX,event.clientY,event.currentTarget);
            onAddPoint(q.x,q.y);
          }
        }
        if(onPickPoint&&selectionTap.current?.id===event.pointerId){
          const tap=selectionTap.current;selectionTap.current=null;
          const stayed=Math.hypot(event.clientX-tap.x,event.clientY-tap.y)<=(event.pointerType==="touch"?16:9);
          if(stayed&&!tap.cancelled&&selectionContacts.current.size<=1){
            event.preventDefault();event.stopPropagation();
            if(tap.index!==null){
              const previous=pointDoubleTap.current,clock=captureTouchTapClock(event);
              if(event.pointerType==="touch"&&onRemovePoint&&purpose==="geometry"&&
                  previous?.index===tap.index&&touchTapWithin(previous.clock,clock,420)&&
                  Math.hypot(previous.x-event.clientX,previous.y-event.clientY)<26){
                pointDoubleTap.current=null;
                ignoreNativeDoubleClickUntil.current=Date.now()+650;
                onRemovePoint(tap.index);
              }else{
                pointDoubleTap.current=event.pointerType==="touch"?{index:tap.index,clock,x:event.clientX,y:event.clientY}:null;
                onPickPoint(tap.index);
              }
            }else if(onCreateAndPickPoint){
              const q=coord(event.clientX,event.clientY,event.currentTarget);
              onCreateAndPickPoint(q.x,q.y);
            }
          }
        }
        selectionContacts.current.delete(event.pointerId);
        if((onPickPoint||item.graphFigureId==="free"&&onAddPoint||onPointMoveEnd)&&event.pointerType!=="mouse")
          freeContacts.current.delete(event.pointerId);
      }}
      onPointerCancelCapture={event=>{
        if(editBlankTap.current?.id===event.pointerId)editBlankTap.current=null;
        if(selectionTap.current?.id===event.pointerId)selectionTap.current=null;
        selectionContacts.current.delete(event.pointerId);
        if((onPickPoint||item.graphFigureId==="free"&&onAddPoint||onPointMoveEnd)&&event.pointerType!=="mouse"){
          freeContacts.current.delete(event.pointerId);
          if(freeTap.current?.id===event.pointerId)freeTap.current=null;
          freePointGesture.current?.cancel();
        }
      }}
      onDoubleClick={e=>{if(purpose==="geometry"){if((e.target as Element).closest(".graph-point")){e.preventDefault();e.stopPropagation()}return;}if(onAddPoint&&purpose!=="unit-circle"){e.preventDefault();e.stopPropagation();if(Date.now()<=ignoreNativeDoubleClickUntil.current)return;if(!(e.target as Element).closest(".lektrus-diagram-grid-toggle,.graph-point")){const p=coord(e.clientX,e.clientY,e.currentTarget);onAddPoint(p.x,p.y)}}}}>
      {(onPickPoint||onPointMoveEnd&&onAddPoint&&item.graphFigureId!=="free"&&!isCoordinatePointGraph(item))&&<rect className="lektrus-connect-drawing-surface" x="0" y="0" width={W} height={H} fill="transparent" pointerEvents="all"/>}
      <defs><marker id={`graph-arrow-${item.id}`} markerWidth="6" markerHeight="6" refX="4" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6" fill="none" stroke={item.graphFigureId?.startsWith("physics-")&&!["physics-optics","physics-refraction","physics-lens","physics-diverging-lens","physics-plane-mirror","physics-total-reflection","physics-prism"].includes(item.graphFigureId??"")?"#2563eb":"#667085"} strokeWidth="1.3"/></marker></defs>
      {item.graphGrid!==false&&<g className="graph-grid" pointerEvents="none">
        {gridX.map(x=><line key={`x${x}`} className={planeLayout?(isPlaneMajorTick(x,planeLayout.labelStep)?"graph-grid-major":undefined):motionAxes?(majorMotionX.has(x)?"graph-grid-major":undefined):Math.abs(x/(step*5)-Math.round(x/(step*5)))<1e-6?"graph-grid-major":undefined}
          x1={sx(x)} x2={sx(x)} y1="0" y2={H}/>)}
        {gridY.map(y=><line key={`y${y}`} className={planeLayout?(isPlaneMajorTick(y,planeLayout.labelStep)?"graph-grid-major":undefined):motionAxes?(majorMotionY.has(y)?"graph-grid-major":undefined):Math.abs(y/(step*5)-Math.round(y/(step*5)))<1e-6?"graph-grid-major":undefined}
          x1="0" x2={W} y1={sy(y)} y2={sy(y)}/>)}
      </g>}
      {item.graphFigureId==="free"&&onAddPoint&&
        <rect className="lektrus-free-drawing-surface" x="0" y="0" width={W} height={H}
          fill="transparent" style={{cursor:"crosshair",touchAction:"none"}}
          onPointerDown={event=>{
            if(!event.isPrimary&&event.pointerType!=="mouse"){
              if(freeTap.current)freeTap.current.cancelled=true;
              return;
            }
            if(event.pointerType==="mouse")freeContacts.current.add(event.pointerId);
            if(freeContacts.current.size>1&&freeTap.current)freeTap.current.cancelled=true;
            if(event.button!==0||freeContacts.current.size>1)return;
            event.preventDefault();event.stopPropagation();
            freeTap.current={id:event.pointerId,x:event.clientX,y:event.clientY,cancelled:false};
            try{event.currentTarget.setPointerCapture(event.pointerId)}catch{/* older WebViews may not support SVG pointer capture */}
          }}
          onPointerMove={event=>{
            if(event.pointerId===freeTap.current?.id&&
              Math.hypot(event.clientX-freeTap.current.x,event.clientY-freeTap.current.y)>(event.pointerType==="touch"?14:9))
              freeTap.current.cancelled=true;
          }}
          onPointerUp={event=>{
            freeContacts.current.delete(event.pointerId);
            const tap=freeTap.current;
            if(!tap||tap.id!==event.pointerId)return;
            freeTap.current=null;
            if(!tap.cancelled&&freeContacts.current.size===0&&onAddPoint){
              event.preventDefault();event.stopPropagation();
              const svg=event.currentTarget.ownerSVGElement;
              if(svg){const p=coord(event.clientX,event.clientY,svg);onAddPoint(p.x,p.y)}
            }
          }}
          onPointerCancel={event=>{
            freeContacts.current.delete(event.pointerId);
            if(freeTap.current?.id===event.pointerId)freeTap.current=null;
          }}
          onClick={event=>{event.preventDefault();event.stopPropagation()}}/>
      }
      <g className="graph-axes">
        {hasY&&xMin<=0&&xMax>=0&&<line x1={sx(0)} x2={sx(0)} y1={H} y2="5" markerEnd={`url(#graph-arrow-${item.id})`}/>}
        {hasX&&yMin<=0&&yMax>=0&&<line x1="0" x2={W-5} y1={sy(0)} y2={sy(0)} markerEnd={`url(#graph-arrow-${item.id})`}/>}
      </g>
      {item.graphAxisLabels!==false&&<g className="graph-axis-labels" data-plane-label-step={planeLayout?.labelStep}>
        {hasX&&(planeXTicks??motionXTicks?.labels??gridX).filter(x=>x!==0).map(x=><text key={`xl${x}`} style={axisLabelStyle}
          data-plane-axis={planeViewport?"x":undefined}
          textAnchor={planeViewport?"middle":undefined}
          x={planeViewport?sx(x):sx(x)+3}
          y={planeViewport?xLabelY:Math.min(H-4,Math.max(13,sy(0)+14))}>{x}</text>)}
        {hasY&&(planeYTicks??motionYTicks?.labels??gridY).filter(y=>y!==0).filter(y=>{
          // At the crossing, omit only a Y number that would collide with X.
          if(!planeViewport||!hasX||Math.abs(sy(y)-(xLabelY-axisLabelFont*.4))>axisLabelFont+4)return true;
          const left=yLabelX(y),right=left+2*axisLabelHalfWidth(y);
          return !planeXTicks?.some(x=>sx(x)+axisLabelHalfWidth(x)+3>left&&sx(x)-axisLabelHalfWidth(x)-3<right);
        }).map(y=><text key={`yl${y}`} style={axisLabelStyle}
          data-plane-axis={planeViewport?"y":undefined}
          dominantBaseline={planeViewport?"central":undefined}
          x={planeViewport?yLabelX(y):Math.min(W-25,Math.max(3,sx(0)+6))}
          y={planeViewport?sy(y):sy(y)-4}>{y}</text>)}
        {hasX&&<text style={axisLabelStyle} x={planeViewport?Math.max(3,W-axisLabelFont-5):W-17} y={Math.max(axisLabelFont+2,Math.min(H-8,sy(0)-9))}>x</text>}
        {hasY&&<text style={axisLabelStyle} x={Math.max(5,Math.min(W-(planeViewport?axisLabelFont+5:18),sx(0)+9))} y={planeViewport?axisLabelFont+3:13}>y</text>}
      </g>}
      {curvePath&&<>
        <defs><clipPath id={curveClipId}><rect x={sx(xMin)} y={sy(yMax)} width={sx(xMax)-sx(xMin)} height={sy(yMin)-sy(yMax)}/></clipPath></defs>
        <path className="graph-curve" d={curvePath} clipPath={`url(#${curveClipId})`}/>
      </>}

      {item.graphProjections&&<g className="graph-projections">{(purpose==="unit-circle"?gp.slice(5,6):gp).map((p,i)=><g key={i}><line x1={sx(p.x)} y1={sy(p.y)} x2={sx(p.x)} y2={sy(0)}/><line x1={sx(p.x)} y1={sy(p.y)} x2={sx(0)} y2={sy(p.y)}/></g>)}</g>}
      <g className="graph-constructions">
        {solid&&item.graphFigureId!=="sphere"&&<g className="lektrus-solid-faces" pointerEvents="none">
          {/* Translucent fills preserve the 3D shape while leaving rear edges visible. */}
          <g className="lektrus-solid-translucent-fill">
            {solidSurfaces.map((face,index)=>
              <polygon key={index} points={face.points.map(p=>`${sx(p.x)},${sy(p.y)}`).join(" ")}
                fill={face.fill}
                fillOpacity={item.graphFigureId==="cylinder"||item.graphFigureId==="cone"?.20:.32}
                stroke="none"/>
            )}
          </g>
          {/* Draw hidden edges through the faces as subtle dashed lines; front edges stay solid. */}
          <g className="lektrus-solid-hidden-edges">
            {solidEdges.filter(edge=>edge.hidden).map((edge,index)=>
              <line key={index}
                x1={sx(edge.start.x)} y1={sy(edge.start.y)} x2={sx(edge.end.x)} y2={sy(edge.end.y)}
                stroke="#7892b3" strokeWidth="1.35" strokeOpacity=".72" strokeDasharray="5 5"
                strokeLinecap="round" vectorEffect="non-scaling-stroke"/>
            )}
          </g>
          <g className="lektrus-solid-front-edges">
            {solidEdges.filter(edge=>!edge.hidden).map((edge,index)=>
              <line key={index}
                x1={sx(edge.start.x)} y1={sy(edge.start.y)} x2={sx(edge.end.x)} y2={sy(edge.end.y)}
                stroke="#345e91" strokeWidth="2.1" strokeOpacity=".96"
                strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
            )}
          </g>
          <g className="lektrus-solid-edge-labels" pointerEvents="none">
            {solidEdges.map((edge,index)=>{
              if(edge.a===undefined||edge.b===undefined)return null;
              const matching=(item.graphSegments??[]).find(segment=>
                segment.a===edge.a&&segment.b===edge.b||segment.a===edge.b&&segment.b===edge.a);
              const manual=matching?.label?.trim();
              const physicalEdges=solidDimensionEdgePairs(item.graphFigureId);
              const dimensionIndex=physicalEdges.findIndex(([a,b])=>a===edge.a&&b===edge.b||a===edge.b&&b===edge.a);
              const value=manual||(dimensionIndex>=0?item.graphGivenSides?.[dimensionIndex]?.trim():"");
              if(!value)return null;
              const ax=sx(edge.start.x),ay=sy(edge.start.y),bx=sx(edge.end.x),by=sy(edge.end.y);
              const dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);
              if(len<1)return null;
              const normalX=-dy/len,normalY=dx/len;
              return <text key={index} x={(ax+bx)/2+normalX*14} y={(ay+by)/2+normalY*14}
                textAnchor="middle" dominantBaseline="middle" className="graph-given-label"
                style={{fontSize:14,fontWeight:700,fill:edge.hidden?"#516987":"#243f67",stroke:"#fff",strokeWidth:5,strokeLinejoin:"round",paintOrder:"stroke"}}>
                {value}
              </text>;
            })}
          </g>
          {item.graphShowLabels!==false&&gp.map((p,i)=>{
            if(!p.label)return null;
            const label=geometryCaptions?.[i];
            return <g key={i} pointerEvents="none">
              {label?.leader&&<line x1={sx(p.x)} y1={sy(p.y)} x2={label.x} y2={label.y} stroke="#788ba3" strokeWidth=".8" strokeDasharray="3 2"/>}
              <text className="graph-figure-label" x={label?.x??sx(p.x)+7} y={label?.y??sy(p.y)-8}
                textAnchor={label?"middle":undefined} dominantBaseline={label?"central":undefined}
                style={{fill:"#293c59",stroke:"#fff",strokeWidth:4,paintOrder:"stroke",fontWeight:650}}>{p.label}</text>
            </g>;
          })}
        </g>}
        {(()=>{const triangle=(item.graphPolygons??[]).find(poly=>poly.points.length===3);if(!triangle)return null;
          const trianglePoints=triangle.points.map(point);if(trianglePoints.some(p=>!p))return null;
          const vertexIndex=item.graphTriangleVertex??0;
          const a=trianglePoints[vertexIndex]!,b=trianglePoints[(vertexIndex+1)%3]!,c=trianglePoints[(vertexIndex+2)%3]!;
          const vx=c.x-b.x,vy=c.y-b.y,length2=vx*vx+vy*vy;
          if(length2<1e-8)return null;
          const midpoint={x:(b.x+c.x)/2,y:(b.y+c.y)/2};
          const t=((a.x-b.x)*vx+(a.y-b.y)*vy)/length2;
          const foot={x:b.x+t*vx,y:b.y+t*vy};
          const ab=distance(a,b),ac=distance(a,c);
          const ratio=ab+ac>1e-8?ab/(ab+ac):.5;
          const bisector={x:b.x+(c.x-b.x)*ratio,y:b.y+(c.y-b.y)*ratio};
          const targets={median:midpoint,altitude:foot,bisector};
          const labels={median:"Медиана",altitude:"Высота",bisector:"Биссектриса"};
          return (item.graphTriangleLines??[]).map(kind=><g key={kind} className="graph-triangle-line">
            <line x1={sx(a.x)} y1={sy(a.y)} x2={sx(targets[kind].x)} y2={sy(targets[kind].y)}/>
            {kind==="altitude"&&(()=>{const length=Math.sqrt(length2),unitX=vx/length,unitY=vy/length;
              const toward={x:(a.x-foot.x),y:(a.y-foot.y)},towardLength=Math.hypot(toward.x,toward.y);
              if(towardLength<1e-7)return null;
              const size=12/scale,normal={x:toward.x/towardLength,y:toward.y/towardLength};
              const p1={x:foot.x+unitX*size,y:foot.y+unitY*size};
              const p2={x:p1.x+normal.x*size,y:p1.y+normal.y*size};
              const p3={x:foot.x+normal.x*size,y:foot.y+normal.y*size};
              return <polyline className="graph-right-angle" points={[[p1.x,p1.y],[p2.x,p2.y],[p3.x,p3.y]].map(([x,y])=>`${sx(x)},${sy(y)}`).join(" ")}/>;
            })()}
            <text x={sx((a.x+targets[kind].x)/2)+6} y={sy((a.y+targets[kind].y)/2)-8}>{labels[kind]}</text>
          </g>);
        })()}
        {Array.from(item.graphPolygons??[],(poly,i)=>{
          if(purpose!=="geometry"||i>0)return null;
          const pts=poly.points.map(point);if(pts.length<3||pts.some(p=>!p))return null;
          const sides=item.graphGivenSides??[],angles=item.graphGivenAngles??[];
          const centroid={x:pts.reduce((sum,p)=>sum+p!.x,0)/pts.length,y:pts.reduce((sum,p)=>sum+p!.y,0)/pts.length};
          const note=()=>({paintOrder:"stroke" as const,stroke:"#fff",strokeWidth:5,strokeLinejoin:"round" as const,fill:"#1c293a",fontSize:15,fontWeight:650});
          return <g key={`dimensions-${i}`} className="graph-dimension-labels">
            {sides.slice(0,pts.length).map((raw,j)=>{
              const value=raw?.trim();if(!value)return null;
              const a=pts[j]!,b=pts[(j+1)%pts.length]!,mx=(a.x+b.x)/2,my=(a.y+b.y)/2;
              const dx=b.x-a.x,dy=b.y-a.y,len=Math.hypot(dx,dy)||1;
              let nx=-dy/len,ny=dx/len;
              if((mx+nx*.3-centroid.x)**2+(my+ny*.3-centroid.y)**2<(mx-nx*.3-centroid.x)**2+(my-ny*.3-centroid.y)**2){nx=-nx;ny=-ny}
              return <text key={j} x={sx(mx)+nx*17} y={sy(my)+(-ny)*17} dy="0.35em" style={note()} textAnchor="middle">{value}</text>;
            })}
            {angles.slice(0,pts.length).map((raw,j)=>{
              const value=raw?.trim();if(!value)return null;
              const p=pts[j]!,dx=p.x-centroid.x,dy=p.y-centroid.y,d=Math.hypot(dx,dy)||1;
              return <text key={j} x={sx(p.x)+dx/d*25} y={sy(p.y)-dy/d*25} textAnchor="middle" style={note()}>{/°$/.test(value)?value:`${value}°`}</text>;
            })}
          </g>;
        })}
        {purpose==="geometry"&&(item.graphFigureId??"").startsWith("trapezoid")&&item.graphGivenSides?.[4]?.trim()&&(()=>{
          const poly=item.graphPolygons?.[0];if(!poly||poly.points.length!==4)return null;
          const bottom=point(poly.points[0]),top=point(poly.points[3]);if(!bottom||!top)return null;
          return <g className="graph-height-dimension">
            <line x1={sx(top.x)} y1={sy(top.y)} x2={sx(top.x)} y2={sy(bottom.y)} stroke="#50647d" strokeDasharray="5 4" strokeWidth="1.5"/>
            <text x={sx(top.x)+12} y={sy((bottom.y+top.y)/2)} className="graph-given-label" style={{paintOrder:"stroke",stroke:"#fff",strokeWidth:4}}>h = {item.graphGivenSides[4]}</text>
          </g>;
        })()}
        {Array.from(item.graphPolygons??[],(poly,i)=>{
          const pts=poly.points.map(point).filter((p):p is NonNullable<typeof p>=>!!p);
          if(pts.length<3)return null;
          const center={x:pts.reduce((v,p)=>v+p.x,0)/pts.length,y:pts.reduce((v,p)=>v+p.y,0)/pts.length};
          const metrics=purpose==="geometry"&&poly.showMetrics?geometryPolygonMetrics(pts):null;
          return <g key={`polygon-${i}`}>
            <polygon points={pts.map(p=>`${sx(p.x)},${sy(p.y)}`).join(" ")} className="graph-polygon"/>
            {poly.label&&<text className="graph-figure-label" x={sx(center.x)} y={sy(center.y)-(metrics?22:0)} textAnchor="middle">{poly.label}</text>}
            {metrics&&<g className="lektrus-live-geometry-metrics" pointerEvents="none">
              <text x={sx(center.x)} y={sy(center.y)} textAnchor="middle">S = {formatGeometryMetric(metrics.area)} ед.²</text>
              <text x={sx(center.x)} y={sy(center.y)+17} textAnchor="middle">P = {formatGeometryMetric(metrics.perimeter)} ед.</text>
            </g>}
          </g>;
        })}
        {(item.graphCircles??[]).map((circle,i)=>{const center=point(circle.center),edge=point(circle.edge);if(!center||!edge)return null;const radius=distance(center,edge);const given=(circle.label.match(/^r\s*=\s*(.+)$/i)?.[1]??(["circle","sphere"].includes(item.graphFigureId??"")?(item.graphGivenSides??[])[i]:undefined))?.trim();const displayedRadius=purpose==="geometry"&&circle.measure?formatGeometryMetric(radius)+" ед.":given;const isSphere=item.graphFigureId==="sphere";return <g key={`circle-${i}`}><circle className="graph-circle" cx={sx(center.x)} cy={sy(center.y)} r={radius*scale}/>{isSphere&&(["equator","meridian"] as const).map(ring=>{
              const points=Array.from({length:65},(_,j)=>{
                const t=2*Math.PI*j/64;
                const x=ring==="equator"?radius*Math.cos(t):radius*Math.cos(t);
                const y=ring==="equator"?radius*Math.sin(t):0;
                const z=ring==="equator"?0:radius*Math.sin(t);
                const projected=projectSolidAxis(x,y,z,orbitX,orbitY);
                return `${sx(center.x+projected.x)},${sy(center.y+projected.y)}`;
              });
              return <polyline key={ring} points={points.join(" ")} fill="none" stroke="#537cc5" strokeDasharray={ring==="equator"?"6 4":"3 5"} strokeWidth="1.4" pointerEvents="none"/>;
            })}{displayedRadius&&purpose==="geometry"&&<g className="graph-radius-dimension"><line x1={sx(center.x)} y1={sy(center.y)} x2={sx(edge.x)} y2={sy(edge.y)} stroke="#57677b" strokeWidth="1.3"/><text x={sx((center.x+edge.x)/2)} y={sy((center.y+edge.y)/2)-12} textAnchor="middle" style={{paintOrder:"stroke",stroke:"#fff",strokeWidth:4,fontWeight:650,fill:"#1c293a"}}>{`r = ${displayedRadius}`}</text></g>}{circle.label&&!/^r\s*=/.test(circle.label)&&<text className="graph-figure-label" x={sx(center.x)+radius*scale+8} y={sy(center.y)-8}>{circle.label}</text>}</g>})}
        {solid&&<g className="lektrus-solid-auxiliary" pointerEvents="none">
          {(item.graphSegments??[]).slice((()=>{
            const id=item.graphFigureId;
            if(id==="cube"||id==="rectangular-prism")return 12;
            if(id==="prism")return 9;
            if(id==="pyramid")return 8;
            if(id==="triangular-pyramid")return 6;
            if(id==="cylinder")return 34;
            if(id==="cone")return 18;
            return 0;
          })()).map((seg,i)=>{
            const a=point(seg.a),b=point(seg.b);
            if(!a||!b)return null;
            return <g key={i}>
              <line x1={sx(a.x)} y1={sy(a.y)} x2={sx(b.x)} y2={sy(b.y)}
                stroke="#3f5b84" strokeWidth="1.9" strokeDasharray={seg.label==="h"?"6 4":undefined}/>
              {seg.label&&<text x={sx((a.x+b.x)/2)+7} y={sy((a.y+b.y)/2)-9}
                className="graph-given-label">{seg.label}</text>}
            </g>;
          })}
        </g>}
        {(solid?[]:(item.graphSegments??[])).map((seg,i)=>{
          const a=point(seg.a),b=point(seg.b);if(!a||!b)return null;
          const vx=b.x-a.x,vy=b.y-a.y,length=Math.hypot(vx,vy);if(length<.001)return null;
          const start=seg.kind==="line"?{x:a.x-vx*100,y:a.y-vy*100}:a;
          let end=seg.kind!=="segment"?{x:b.x+vx*100,y:b.y+vy*100}:b;
          if(seg.kind==="ray"){
            const tx=vx>0?(xMax-a.x)/vx:vx<0?(xMin-a.x)/vx:Infinity;
            const ty=vy>0?(yMax-a.y)/vy:vy<0?(yMin-a.y)/vy:Infinity;
            const t=Math.max(0,Math.min(tx,ty)-.14/length);
            end={x:a.x+vx*t,y:a.y+vy*t};
          }
          const rayControl=rayFigure&&seg.kind==="ray"&&i===0;
          const dimension=purpose==="geometry"&&seg.kind==="segment"&&seg.measure?
            formatGeometryMetric(geometryDistance(a,b))+" ед.":"";
          const segmentText=dimension||seg.label;
          return <g key={`segment-${i}`}>
            {Array.from({length:seg.bondOrder??1},(_,bondIndex)=>{
              const ax=sx(start.x),ay=sy(start.y),bx=sx(end.x),by=sy(end.y);
              const screenLength=Math.hypot(bx-ax,by-ay)||1;
              const shift=(bondIndex-((seg.bondOrder??1)-1)/2)*4;
              const ox=-(by-ay)/screenLength*shift,oy=(bx-ax)/screenLength*shift;
              return <line key={bondIndex} className={seg.scienceArrow&&item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("physics-optics")&&!["physics-refraction","physics-lens","physics-diverging-lens","physics-plane-mirror","physics-total-reflection","physics-prism"].includes(item.graphFigureId??"")?"graph-segment graph-force-vector":"graph-segment graph-object-segment"}
                x1={ax+ox} y1={ay+oy} x2={bx+ox} y2={by+oy}
                markerEnd={(seg.scienceArrow||seg.kind==="ray")&&(seg.bondOrder??1)===1&&Math.hypot(end.x-start.x,end.y-start.y)>.5?`url(#graph-arrow-${item.id})`:undefined}/>;
            })}
            {seg.scienceCircuitSymbol&&seg.scienceCircuitSymbol!=="wire"&&
              <ScienceCircuitGlyph type={seg.scienceCircuitSymbol}
                x={(sx(a.x)+sx(b.x))/2} y={(sy(a.y)+sy(b.y))/2}
                angle={Math.atan2(sy(b.y)-sy(a.y),sx(b.x)-sx(a.x))*180/Math.PI}/>}
            {rayControl&&onRayChange&&<line x1={sx(start.x)} y1={sy(start.y)} x2={sx(end.x)} y2={sy(end.y)}
              data-board-interactive="true"
              stroke="transparent" strokeWidth="24" style={{cursor:"grab",touchAction:"none"}} onPointerDown={beginRayDrag}
              aria-label="Перетащите луч, чтобы изменить направление"/>}
            {segmentText&&<text className="graph-figure-label"
              x={scienceCaptionLayout?.lines[i]?.x??(sx((a.x+b.x)/2+(seg.labelDx??0))+(seg.labelDx==null?6:0))}
              y={scienceCaptionLayout?.lines[i]?.y??(sy((a.y+b.y)/2+(seg.labelDy??0))-(seg.labelDy==null?7:0))}>{segmentText}</text>}
          </g>;
        })}
        {item.graphFigureId==="parallel"&&item.graphParallelMarks?.[0]&&gp.length>=6&&(()=>{
          const firstA=point(0),firstB=point(1),secondA=point(2),secondB=point(3);
          const transversal=item.graphSegments?.find((seg,i)=>i>=2&&seg.kind==="line");
          const crossA=transversal?point(transversal.a):undefined,crossB=transversal?point(transversal.b):undefined;
          if(!firstA||!firstB||!secondA||!secondB||!crossA||!crossB)return null;
          const bx=firstB.x-firstA.x,by=firstB.y-firstA.y,tx=crossB.x-crossA.x,ty=crossB.y-crossA.y;
          const blen=Math.hypot(bx,by),tlen=Math.hypot(tx,ty),det=bx*ty-by*tx;
          if(blen<.01||tlen<.01||Math.abs(det)<.02)return null;
          const intersection=(origin:{x:number;y:number})=>{
            const rx=origin.x-crossA.x,ry=origin.y-crossA.y;
            const factor=(ry*tx-rx*ty)/det;
            return {x:origin.x+bx*factor,y:origin.y+by*factor};
          };
          const centers=[intersection(firstA),intersection(secondA)];
          const kind=item.graphParallelMarks[0];
          const pairs:Record<NonNullable<Item["graphParallelMarks"]>[number], [number,number,number][]> = {
            corresponding:[[0,1,1],[1,1,1]],
            "alternate-interior":[[0,1,1],[1,-1,-1]],
            "alternate-exterior":[[0,1,-1],[1,-1,1]],
            "same-side-interior":[[0,1,1],[1,1,-1]],
            vertical:[[0,1,1],[0,-1,-1]],
            adjacent:[[0,1,1],[0,1,-1]]
          };
          const selected=pairs[kind];
          if(!selected)return null;
          return <g className="graph-parallel-theorem" style={{pointerEvents:"none"}}>
            {selected.map(([intersectionIndex,baseDirection,transDirection],i)=>{
              const at=centers[intersectionIndex];
              const v1={x:bx/blen*baseDirection,y:by/blen*baseDirection};
              const v2={x:tx/tlen*transDirection,y:ty/tlen*transDirection};
              const start=Math.atan2(-v1.y,v1.x),end=Math.atan2(-v2.y,v2.x);
              let sweep=end-start;
              while(sweep>Math.PI)sweep-=2*Math.PI;
              while(sweep< -Math.PI)sweep+=2*Math.PI;
              const radius=30+6*i;
              const path=`M ${sx(at.x)+radius*Math.cos(start)} ${sy(at.y)+radius*Math.sin(start)}
                A ${radius} ${radius} 0 0 ${sweep>=0?1:0}
                ${sx(at.x)+radius*Math.cos(start+sweep)} ${sy(at.y)+radius*Math.sin(start+sweep)}`;
              const mid=start+sweep/2,mark=item.graphGivenAngles?.[i]?.trim();
              return <g key={i}>
                <path d={path} fill="none" stroke={i?"#db7744":"#356cc9"} strokeWidth="3.6" strokeLinecap="round"/>
                <text x={sx(at.x)+(radius+16)*Math.cos(mid)} y={sy(at.y)+(radius+16)*Math.sin(mid)}
                  textAnchor="middle" dominantBaseline="middle"
                  style={{fill:"#24354e",fontWeight:700,fontSize:14,paintOrder:"stroke",stroke:"#fff",strokeWidth:5}}>
                  {mark?(/°$/.test(mark)?mark:`${mark}°`):`∠${i+1}`}
                </text>
              </g>;
            })}
          </g>;
        })()}
        {(item.graphAngles??[]).map((angle,i)=>{const a=point(angle.a),v=point(angle.vertex),b=point(angle.b);if(!a||!v||!b)return null;const start=Math.atan2(sy(a.y)-sy(v.y),sx(a.x)-sx(v.x)),end=Math.atan2(sy(b.y)-sy(v.y),sx(b.x)-sx(v.x));let diff=end-start;if(purpose==="unit-circle"){while(diff>0)diff-=2*Math.PI;while(diff<=-2*Math.PI)diff+=2*Math.PI;}else{while(diff>Math.PI)diff-=2*Math.PI;while(diff< -Math.PI)diff+=2*Math.PI;}const radius=26;const p1={x:sx(v.x)+radius*Math.cos(start),y:sy(v.y)+radius*Math.sin(start)},p2={x:sx(v.x)+radius*Math.cos(start+diff),y:sy(v.y)+radius*Math.sin(start+diff)};const isRight=purpose!=="unit-circle"&&Math.abs(Math.abs(diff)-Math.PI/2)<.015;const corner={x:p1.x+radius*Math.cos(start+diff),y:p1.y+radius*Math.sin(start+diff)};const arcPath=isRight?`M ${p1.x} ${p1.y} L ${corner.x} ${corner.y} L ${p2.x} ${p2.y}`:`M ${p1.x} ${p1.y} A ${radius} ${radius} 0 ${Math.abs(diff)>Math.PI?1:0} ${diff>0?1:0} ${p2.x} ${p2.y}`;return <g key={`angle-${i}`}><path className="graph-angle" d={arcPath}/>{<text className="graph-figure-label" x={sx(v.x)+(radius+13)*Math.cos(start+diff/2)} y={sy(v.y)+(radius+13)*Math.sin(start+diff/2)}>{purpose==="unit-circle"?formatPiRadians(Math.abs(diff)):angle.autoMeasure?formatGeometryMetric(geometryAngle(a,v,b)??NaN)+"°":angle.label ? (/°$/.test(angle.label)?angle.label:/^\d+(?:[.,]\d+)?$/.test(angle.label)?angle.label+"°":angle.label) : ""}</text>}</g>})}
        {purpose==="geometry"&&["cylinder","cone"].includes(item.graphFigureId??"")&&(()=>{
          const radius=(item.graphGivenSides??[])[0]?.trim(),height=(item.graphGivenSides??[])[1]?.trim();
          const base=point(0),side=point(8),top=point(item.graphFigureId==="cylinder"?17:17);
          return <g className="graph-solid-dimensions">
            {radius&&base&&side&&<text x={sx((base.x+side.x)/2)} y={sy(base.y)-15} textAnchor="middle" className="graph-given-label">r = {radius}</text>}
            {height&&base&&top&&<text x={sx(base.x)+28} y={sy((base.y+top.y)/2)} className="graph-given-label">h = {height}</text>}
          </g>;
        })()}
        {(item.graphMidpoints??[]).map((m,i)=>{const a=point(m.a),b=point(m.b);if(!a||!b)return null;const x=(a.x+b.x)/2,y=(a.y+b.y)/2;return <g key={`mid-${i}`}><circle className="graph-midpoint" cx={sx(x)} cy={sy(y)} r="4"/>{m.label&&<text className="graph-figure-label" x={sx(x)+8} y={sy(y)-7}>{m.label}</text>}</g>})}
      </g>
      {item.graphConnectPoints===true&&gp.length>1&&<polyline className="graph-point-line" points={(purpose==="number-line"?gp.slice(0,2):motionAxes?[...gp].sort((a,b)=>a.x-b.x):gp).map(p=>`${sx(p.x)},${sy(p.y)}`).join(" ")}/>}
      {pickedPoints&&pickedPoints.length>1&&
        <polyline className="lektrus-link-pending-path" pointerEvents="none"
          points={pickedPoints.map(i=>gp[i]).filter(Boolean).map(p=>`${sx(p.x)},${sy(p.y)}`).join(" ")}/>}
      {(solid?[]:gp).map((p,i)=>{if(rayFigure&&i!==0)return null;const pointColor=p.color??"#111111";
        const selectable=!!onPickPoint;
        const movable=!!(onPointMove||onPointMoveEnd)&&!selectable&&(purpose!=="unit-circle"||i>=5);
        const closesHere=closingVertex===i&&!!onCloseFreePolygon&&!selectable;
        const picked=pickedPoints?.includes(i)??false;
        return <g data-board-interactive={movable&&item.graphFigureId?.startsWith("physics-")||onRemovePoint&&isCoordinatePointGraph(item)?"true":undefined} className={`graph-point ${movable?"draggable":""} ${onRemovePoint?"removable":""} ${closesHere?"lektrus-free-close-target":""} ${selectable?"lektrus-link-pickable":""} ${picked?"lektrus-link-picked":""}`} key={i}
        onDoubleClick={onRemovePoint&&(purpose==="geometry"||isCoordinatePointGraph(item))?(e)=>{e.preventDefault();e.stopPropagation();if(Date.now()>ignoreNativeDoubleClickUntil.current)onRemovePoint(i);ignoreNativeDoubleClickUntil.current=0}:undefined}
        onPointerDown={movable||closesHere||selectable||!!onRemovePoint?(e)=>{
          if(e.button!==0||!e.isPrimary||graphPointerCleanup.current||
            (item.graphFigureId==="free"||selectable||onPointMoveEnd)&&freeContacts.current.size>1)return;
          e.preventDefault();e.stopPropagation();
          const svg=e.currentTarget.ownerSVGElement;
          if(!svg)return;
          const startX=e.clientX,startY=e.clientY,id=e.pointerId;
          let didMove=false,cancelled=false;
          let lastPosition:{x:number;y:number}|null=null;
          const gesture={cancel:()=>{cancelled=true}};
          const coordinateOrigin=isCoordinatePointGraph(item)?item.graphPoints:undefined;
          if(item.graphFigureId==="free"||selectable||onPointMoveEnd)freePointGesture.current=gesture;
          const move=(ev:PointerEvent)=>{
            if(ev.pointerId!==id||cancelled)return;
            if(Math.hypot(ev.clientX-startX,ev.clientY-startY)>(ev.pointerType==="touch"?14:7))didMove=true;
            if(!didMove||!movable)return;
            const q=coord(ev.clientX,ev.clientY,svg,i);
            lastPosition=q;
            if(onPointMoveEnd)setLiveVertex({index:i,x:q.x,y:q.y,coordinateOrigin});
            else onPointMove?.(i,q.x,q.y);
          };
          const cleanup=()=>{
            window.removeEventListener("pointermove",move,true);
            window.removeEventListener("pointerup",up,true);
            window.removeEventListener("pointercancel",cancel,true);
            window.removeEventListener("pointerdown",secondaryPointer,true);
            window.removeEventListener("blur",blur);
            if(graphPointerCleanup.current===cleanup)graphPointerCleanup.current=null;
            if(freePointGesture.current===gesture)freePointGesture.current=null;
            freeContacts.current.delete(id);
          };
          const up=(ev:PointerEvent)=>{
            if(ev.pointerId!==id)return;
            cleanup();
            if(onPointMoveEnd){setLiveVertex(null);if(!cancelled&&didMove&&lastPosition)onPointMoveEnd(i,lastPosition.x,lastPosition.y);}
            if(!cancelled&&!didMove&&ev.pointerType==="touch"&&onRemovePoint&&(purpose==="geometry"||isCoordinatePointGraph(item))){
              const previous=pointDoubleTap.current,clock=captureTouchTapClock(ev);
              pointDoubleTap.current={index:i,clock,x:ev.clientX,y:ev.clientY};
              if(previous?.index===i&&touchTapWithin(previous.clock,clock,420)&&Math.hypot(previous.x-ev.clientX,previous.y-ev.clientY)<26){
                pointDoubleTap.current=null;
                ignoreNativeDoubleClickUntil.current=Date.now()+650;
                ev.preventDefault();ev.stopPropagation();onRemovePoint(i);return;
              }
            }
            // SVG capture owns vertex selection for both mouse and touch.
            // Calling onPickPoint here as well selected the same point twice,
            // breaking segments, polygons and circles on the board.
            if(!cancelled&&!didMove&&closesHere&&!selectable){
              ev.preventDefault();ev.stopPropagation();
              onCloseFreePolygon?.();
            }
          };
          const blur=()=>{cleanup();if(onPointMoveEnd)setLiveVertex(null);};
          const cancel=(ev:PointerEvent)=>{if(ev.pointerId===id)blur();};
          const secondaryPointer=(ev:PointerEvent)=>{
            if(ev.pointerId!==id&&ev.pointerType==="touch"){cancelled=true;setLiveVertex(null);}
          };
          // Capture-phase window listeners run before board pinch handlers.
          // They cannot become stranded if the canvas consumes bubble events.
          graphPointerCleanup.current=cleanup;
          window.addEventListener("pointermove",move,true);
          window.addEventListener("pointerup",up,true);
          window.addEventListener("pointercancel",cancel,true);
          window.addEventListener("pointerdown",secondaryPointer,true);
          window.addEventListener("blur",blur);
        }:undefined}>
        {closesHere&&<circle className="lektrus-free-close-ring" cx={sx(p.x)} cy={sy(p.y)} r="14" pointerEvents="none"/>}
        {picked&&<circle className="lektrus-link-picked-ring" cx={sx(p.x)} cy={sy(p.y)} r="16" pointerEvents="none"/>}
        {(movable||closesHere||selectable||onRemovePoint)&&<circle className="graph-point-hit" cx={sx(p.x)} cy={sy(p.y)} r={selectable?(typeof window!=="undefined"&&window.matchMedia("(pointer:coarse)").matches?27:17):item.graphFigureId==="free"?(typeof window!=="undefined"&&window.matchMedia("(pointer:coarse)").matches?26:16):(typeof window!=="undefined"&&window.matchMedia("(pointer:coarse)").matches?23:14)}/>}
        {closesHere&&<title>Коснитесь, чтобы замкнуть фигуру. Перетащите, чтобы переместить точку.</title>}
        {selectable&&<title>Выбрать точку {p.label||i+1} для построения</title>}
        {!((item.graphFigureId??"").startsWith("physics-")&&
          (item.graphSegments??[]).some(s=>s.scienceArrow&&s.b===i))&&
          <circle cx={sx(p.x)} cy={sy(p.y)}
           r={(item.graphFigureId??"").startsWith("physics-")?2.5:["line","segment","ray","parallel","perpendicular"].includes(item.graphFigureId??"")?2.8:movable?5:4}
           style={{fill:purpose==="number-line"&&i<2&&(p.x===intervalEnds?.[0].x?item.graphIntervalStartClosed===false:item.graphIntervalEndClosed===false)?"#ffffff":pointColor,stroke:pointColor,strokeWidth:["line","segment","ray","parallel","perpendicular"].includes(item.graphFigureId??"")?1.2:undefined}}/>}
        {item.graphShowLabels!==false&&(purpose==="number-line"||purpose==="unit-circle"&&i>0||p.label)&&
          <g pointerEvents="none">
          {geometryCaptions?.[i]?.leader&&<line x1={sx(p.x)} y1={sy(p.y)} x2={geometryCaptions[i]!.x} y2={geometryCaptions[i]!.y} stroke="#788ba3" strokeWidth=".8" strokeDasharray="3 2"/>}
          <text x={scienceCaptionLayout?.points[i]?.x??geometryCaptions?.[i]?.x??(sx(p.x+(item.graphPoints?.[i]?.labelDx??0))+8)}
           y={scienceCaptionLayout?.points[i]?.y??geometryCaptions?.[i]?.y??(sy(p.y+(item.graphPoints?.[i]?.labelDy??0))-9)}
           textAnchor={geometryCaptions?.[i]?"middle":undefined} dominantBaseline={geometryCaptions?.[i]?"central":undefined}
           style={{fill:pointColor}}>{purpose==="number-line"?p.x:purpose==="unit-circle"&&i>0?formatPiRadians(Math.atan2(p.y,p.x)):p.label}</text></g>}
      </g>})}
      {isCoordinatePlane(item)&&onPlaneZoom&&<g className="lektrus-diagram-grid-toggle" transform={diagramControlsTransform(153)} data-board-interactive="true">
        {([["−",1.25,"Уменьшить масштаб плоскости"],["+",.8,"Увеличить масштаб плоскости"]] as const).map(([symbol,factor,label],index)=>
          <g key={symbol} transform={`translate(${index*35} 0)`} role="button" tabIndex={0} className="lektrus-grid-control" aria-label={label}
            onPointerDown={event=>event.stopPropagation()} onPointerUp={event=>event.stopPropagation()}
            onDoubleClick={event=>{event.preventDefault();event.stopPropagation()}}
            onClick={event=>{event.preventDefault();event.stopPropagation();onPlaneZoom(factor)}}
            onKeyDown={event=>{if(event.key!=="Enter"&&event.key!==" ")return;event.preventDefault();event.stopPropagation();onPlaneZoom(factor)}}>
            <title>{label}</title><rect width="30" height="25" rx="7"/>
            <text x="15" y="13" textAnchor="middle" dominantBaseline="central" pointerEvents="none" style={{fontSize:20,fill:"currentColor"}}>{symbol}</text>
          </g>)}
      </g>}
      {(purpose==="geometry"||isCoordinatePointGraph(item))&&onGridChange&&<g className="lektrus-diagram-grid-toggle" transform={diagramControlsTransform(83)} data-board-interactive="true">
        <g role="button" tabIndex={0} className="lektrus-grid-control"
          aria-label={item.graphGrid===false?"Показать сетку":"Скрыть сетку"}
          aria-pressed={item.graphGrid!==false}
          onPointerDown={event=>event.stopPropagation()}
          onPointerUp={event=>event.stopPropagation()}
          onClick={event=>{event.preventDefault();event.stopPropagation();onGridChange(item.graphGrid===false)}}
          onKeyDown={event=>{if(event.key!=="Enter"&&event.key!==" ")return;event.preventDefault();event.stopPropagation();onGridChange(item.graphGrid===false)}}>
          <title>{item.graphGrid===false?"Показать сетку":"Скрыть сетку"}</title>
          <rect width="30" height="25" rx="7" className={item.graphGrid!==false?"is-on":""}/>
          <g stroke="currentColor" strokeWidth="1.25" fill="none" pointerEvents="none">
            <rect x="8" y="6" width="14" height="13" rx="1"/>
            <path d="M15 6v13M8 12.5h14"/>
          </g>
        </g>
        {onSnapChange&&<g transform="translate(35 0)" role="button" tabIndex={0}
          className="lektrus-grid-control" aria-label={graphPointSnapEnabled(item)?"Отключить привязку к сетке":"Включить привязку к сетке"}
          aria-pressed={graphPointSnapEnabled(item)}
          onPointerDown={event=>event.stopPropagation()}
          onPointerUp={event=>event.stopPropagation()}
          onClick={event=>{event.preventDefault();event.stopPropagation();onSnapChange(!graphPointSnapEnabled(item))}}
          onKeyDown={event=>{if(event.key!=="Enter"&&event.key!==" ")return;event.preventDefault();event.stopPropagation();onSnapChange(!graphPointSnapEnabled(item))}}>
          <title>{graphPointSnapEnabled(item)?"Отключить привязку к сетке":"Включить привязку к сетке"}</title>
          <rect width="30" height="25" rx="7" className={graphPointSnapEnabled(item)?"is-on":""}/>
          <g stroke="currentColor" strokeWidth="1.15" fill="none" pointerEvents="none"
             strokeLinecap="round" strokeLinejoin="round">
            {/* Grid junction and a short arrow moving the loose point into it. */}
            <path d="M9 5.5v14M15 5.5v14M21 5.5v14M6 9.5h18M6 15.5h18" opacity=".42"/>
            <path d="M21 8.5l-5 5M16.4 10.5l-.4 3.1 3.1-.4" strokeWidth="1.65"/>
            <circle cx="15" cy="15.5" r="2.45" fill="currentColor" stroke="var(--lt-raised,#fff)" strokeWidth=".9"/>
            {!graphPointSnapEnabled(item)&&<path d="M6 21L24 4" stroke="#fff" strokeWidth="3.2"/>}
            {!graphPointSnapEnabled(item)&&<path d="M6 21L24 4" strokeWidth="1.6"/>}
          </g>
        </g>}
      </g>}
      {solid&&<g className="lektrus-orbit-control" transform="translate(0 48)" role="button" tabIndex={onRotate?0:-1}
        aria-label="Повернуть объёмную фигуру: перетащите манипулятор в углу"
        onPointerDown={beginOrbit}
        onDoubleClick={e=>{e.preventDefault();e.stopPropagation();onRotate?.(25,-35)}}
        onKeyDown={e=>{
          if(!onRotate)return;
          let x=orbitX,y=orbitY;
          if(e.key==="ArrowLeft")y-=15;
          else if(e.key==="ArrowRight")y+=15;
          else if(e.key==="ArrowUp")x=Math.min(85,x+15);
          else if(e.key==="ArrowDown")x=Math.max(-85,x-15);
          else return;
          e.preventDefault();e.stopPropagation();onRotate(x,y);
        }}
        style={{cursor:onRotate?"grab":"default",touchAction:"none"}}>
        <title>Повернуть фигуру: перетащите оси мышью или пальцем. Двойное нажатие: стандартный вид.</title>
        <circle cx="551" cy="50" r="37" fill="#fff" fillOpacity=".95" stroke="#9cacc1" strokeWidth="1.7"/>
        {(["x","y","z"] as const).map((axis,i)=>{
          const dir=axis==="x"?projectSolidAxis(1,0,0,orbitX,orbitY):axis==="y"?projectSolidAxis(0,1,0,orbitX,orbitY):projectSolidAxis(0,0,1,orbitX,orbitY);
          const x=551+dir.x*23,y=50-dir.y*23;
          const colors=["#e36d65","#4e9b76","#567bdd"];
          return <g key={axis} pointerEvents="none"><line x1="551" y1="50" x2={x} y2={y} stroke={colors[i]} strokeWidth="2.7" strokeLinecap="round"/>
            <text x={x+3} y={y-3} fontSize="11" fontWeight="750" fill={colors[i]}>{axis.toUpperCase()}</text></g>;
        })}
        <circle cx="551" cy="50" r="4" fill="#31435b" pointerEvents="none"/>
        <circle cx="551" cy="50" r="37" fill="transparent" stroke="none"/>
      </g>}
    </svg>
  </div>;
}

function TableView({ item }: { item: Item }) {
  const rows = Math.max(1, item.tableRows ?? 3);
  const cols = Math.max(1, item.tableCols ?? 3);
  const cells = item.tableCells ?? [];
  const header = item.tableHeader !== false;
  return (
    <div className={`table-view ${item.tableStripe ? "table-striped" : ""} ${item.tableCompact ? "table-compact" : ""}`} style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))`, gridTemplateRows: `repeat(${rows}, minmax(0, 1fr))`, fontSize: item.fontSize ?? 13, textAlign: item.tableAlign ?? "left" }}>
      {Array.from({ length: rows * cols }, (_, index) => (
        <div key={index} className={`table-cell ${header && index < cols ? "table-cell-header" : ""} ${item.tableStripe && Math.floor(index / cols) % 2 === 1 ? "table-cell-striped" : ""}`}><span>{cells[index] ?? ""}</span></div>
      ))}
    </div>
  );
}

function ChecklistView({ item, onToggle }: { item: Item; onToggle?: (index: number) => void }) {
  const entries = item.checklistItems?.length ? item.checklistItems : ["Новый пункт"];
  const done = item.checklistDone ?? entries.map(() => false);
  const completed = entries.filter((_, index) => done[index]).length;
  const accent = item.color ?? "#5355c9";
  return (
    <div className="checklist-view" style={{ fontSize: item.fontSize ?? 15 }}>
      <div className="checklist-title"><strong>{item.text.trim() || "Чек-лист"}</strong><span style={{ color: accent, backgroundColor: `${accent}16` }}>{completed}/{entries.length}</span></div>
      <div className="checklist-rows">
        {entries.map((entry, index) => (
          <div key={index} className={`checklist-row ${done[index] ? "done" : ""}`}>
            <button
              type="button"
              className="checklist-box"
              disabled={!onToggle || item.locked}
              style={{ borderColor: accent, backgroundColor: done[index] ? accent : "#fff" }}
              onPointerDown={(e) => { if (onToggle) e.stopPropagation(); }}
              onClick={(e) => { if (!onToggle) return; e.stopPropagation(); onToggle(index); }}
              aria-label={done[index] ? `Снять отметку: ${entry || `Пункт ${index + 1}`}` : `Отметить выполненным: ${entry || `Пункт ${index + 1}`}`}
            >{done[index] ? "✓" : ""}</button>
            <span>{entry || "Пустой пункт"}</span>
          </div>
        ))}
      </div>
      <div className="checklist-progress"><i style={{ width: `${entries.length ? completed / entries.length * 100 : 0}%`, backgroundColor: accent }} /></div>
    </div>
  );
}

function QuizView({ item, onSelect }: { item: Item; onSelect?: (index: number) => void }) {
  const options = item.quizOptions?.length ? item.quizOptions : ["Вариант 1", "Вариант 2"];
  const correct = Math.max(0, Math.min(options.length - 1, item.quizCorrect ?? 0));
  const selected = item.quizSelected;
  const revealed = item.quizRevealed === true;
  const accent = item.color ?? "#5355c9";
  return (
    <div className={`quiz-view ${revealed ? "revealed" : ""}`} style={{ fontSize: item.fontSize ?? 15 }}>
      <div className="quiz-question-row">
        <span className="quiz-mark" style={{ color: accent, backgroundColor: `${accent}16` }}>?</span>
        <strong>{item.text.trim() || "Вопрос"}</strong>
      </div>
      <div className="quiz-options">
        {options.map((option, index) => {
          const isSelected = selected === index;
          const isCorrect = revealed && index === correct;
          const isWrong = revealed && isSelected && index !== correct;
          return (
            <button
              type="button"
              key={index}
              className={`quiz-option ${isSelected ? "selected" : ""} ${isCorrect ? "correct" : ""} ${isWrong ? "wrong" : ""}`}
              disabled={!onSelect || item.locked}
              onPointerDown={(e) => { if (onSelect) e.stopPropagation(); }}
              onClick={(e) => { if (!onSelect) return; e.stopPropagation(); onSelect(index); }}
              style={!revealed && isSelected ? { borderColor: accent, boxShadow: `0 0 0 2px ${accent}18` } : undefined}
            >
              <span>{String.fromCharCode(65 + index)}</span>
              <b>{option || `Вариант ${index + 1}`}</b>
              {isCorrect && <i>✓</i>}
              {isWrong && <i>×</i>}
            </button>
          );
        })}
      </div>
      <div className="quiz-footer">
        <span>{selected == null ? "Ответ ещё не выбран" : revealed ? (selected === correct ? "Верно" : "Есть ошибка") : `Выбран ответ ${String.fromCharCode(65 + selected)}`}</span>
        {revealed && item.quizExplanation?.trim() && <em>{item.quizExplanation}</em>}
      </div>
    </div>
  );
}

function FlashcardView({ item, onFlip }: { item: Item; onFlip?: () => void }) {
  const flipped = item.flashcardFlipped === true;
  const accent = item.color ?? "#5355c9";
  const content = flipped ? (item.flashcardBack?.trim() || "Ответ") : (item.text.trim() || "Вопрос");
  return (
    <div className={`flashcard-view ${flipped ? "flipped" : ""}`} style={{ fontSize: item.fontSize ?? 18, borderColor: `${accent}55` }}>
      <div className="flashcard-side-label" style={{ color: accent, backgroundColor: `${accent}12` }}>{flipped ? "Ответ" : "Вопрос"}</div>
      <div className="flashcard-content">{content}</div>
      <button className="flashcard-flip-button" disabled={!onFlip||item.locked} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); onFlip?.(); }} style={{ color: accent }} title={flipped ? "Показать вопрос" : "Показать ответ"}>
        <Icon name="flip" size={14}/><span>{flipped ? "Вопрос" : "Ответ"}</span>
      </button>
    </div>
  );
}

function CoverView({ item, onToggle }: { item: Item; onToggle?: () => void }) {
  const accent=item.color??"#5355c9", opacity=item.coverOpen?0:Math.max(0,Math.min(1,item.coverOpacity??1));
  return <div className={`cover-view ${opacity===0?"open":"closed"}`} style={{borderColor:opacity===0?"transparent":accent,background:`color-mix(in srgb, ${accent} ${opacity*100}%, transparent)`,boxShadow:opacity===0?"none":undefined}}>
    {onToggle&&<button type="button" className="cover-toggle" onPointerDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();onToggle()}} title={opacity===0?"Закрыть шторку":"Сделать прозрачной"}><Icon name={opacity===0?"eye-off":"eye"} size={14}/></button>}
  </div>;
}

function CommentCard({ item }: { item: Item }) {
  return (
    <div className={`comment-card ${item.resolved ? "resolved" : ""}`} style={{ background: item.color ?? "#fff8d6" }}>
      <div className="comment-card-head"><span className="comment-dot" /><strong>{item.resolved ? "Решено" : "Комментарий"}</strong></div>
      <div className="comment-card-text">{item.text || <span>Двойной щелчок — написать комментарий</span>}</div>
      {item.commentTargetId && <div className="comment-attached">Привязан к объекту</div>}
    </div>
  );
}

const itemLabel = (item: Item) => {
  if (item.kind === "image") return item.name || "Изображение";
  if (item.kind === "pdf") return item.name || "PDF";
  if (item.kind === "linkmedia") return item.mediaTitle || "Мультимедиа";
  if (item.kind === "pen") return "Карандаш";
  if (item.kind === "marker") return "Маркер";
  if (item.kind === "connector") return item.text.trim() || (item.connectorStyle === "line" ? "Линия" : item.connectorStyle === "double" ? "Двусторонняя стрелка" : "Стрелка");
  if (item.kind === "frame") return item.text.trim() || "Фрейм";
  if (item.kind === "comment") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Комментарий";
  if (item.kind === "table") return item.name?.trim() || `Таблица ${item.tableRows ?? 3}×${item.tableCols ?? 3}`;
  if (item.kind === "formula") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Формула";
  if (item.kind === "fraction") return item.text.trim().slice(0,44) || "Дробная модель";
  if (item.kind === "graph") return item.text.trim().slice(0,44) || boardObjectTypeName(item);
  if (item.kind === "checklist") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Чек-лист";
  if (item.kind === "quiz") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Вопрос";
  if (item.kind === "flashcard") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Карточка";
  if (item.kind === "cover") return item.text.trim().replace(/\s+/g, " ").slice(0, 44) || "Шторка";
  if (item.kind === "shape") return `Фигура · ${item.shapeType ?? "rounded"}`;
  const text = item.text.trim().replace(/\s+/g, " ");
  return text ? text.slice(0, 44) : item.kind === "sticky" ? "Стикер" : "Текст";
};

const itemKindLabel = (item: Item) => {
  if (item.kind === "frame") return "Фрейм / раздел";
  if (item.kind === "comment") return item.resolved ? "Комментарий · решён" : "Комментарий";
  if (item.kind === "table") return "Таблица";
  if (item.kind === "formula") return "Формула";
  if (item.kind === "fraction") return "Дробная модель";
  if (item.kind === "graph") return boardObjectTypeName(item);
  if (item.kind === "checklist") return "Чек-лист / задание";
  if (item.kind === "quiz") return "Вопрос / мини-тест";
  if (item.kind === "flashcard") return item.flashcardFlipped ? "Карточка · ответ" : "Карточка · вопрос";
  if (item.kind === "cover") return item.coverOpen ? "Шторка · открыта" : "Шторка · закрыта";
  if (item.kind === "sticky") return "Стикер";
  if (item.kind === "text") return "Текст";
  if (item.kind === "shape") return "Фигура";
  if (item.kind === "connector") return "Связь";
  if (item.kind === "image") return "Изображение";
  if (item.kind === "pdf") return "PDF";
  if (item.kind === "linkmedia") return "Видео / аудио по ссылке";
  if (item.kind === "pen") return "Карандаш";
  return "Маркер";
};

const itemIconName = (item: Item): IconName => {
  if (item.kind === "image" || item.kind === "pdf") return "media";
  if (item.kind === "linkmedia") return "linkmedia";
  if (item.kind === "connector") return "connector";
  if (item.kind === "frame") return "frame";
  if (item.kind === "comment") return "comment";
  if (item.kind === "table") return "table";
  if (item.kind === "formula") return "formula";
  if (item.kind === "graph") return "graph";
  if (item.kind === "fraction") return "shape";
  if (item.kind === "checklist") return "checklist";
  if (item.kind === "quiz") return "quiz";
  if (item.kind === "flashcard") return "flashcard";
  if (item.kind === "cover") return "cover";
  if (item.kind === "sticky") return "sticky";
  if (item.kind === "text") return "text";
  if (item.kind === "shape") return "shape";
  if (item.kind === "pen") return "pen";
  return "marker";
};

function LegacyBoardApp({ authUser, boardSummary, accountRole, isAppAdmin = false, adminMaintenance = false, adminInvisible = false, onAdminInvisibleChange, globalRolePreview="actual", onGlobalRolePreviewChange, onBackToBoards, onLogout, onBoardChanged, initialRemoteVersion = null, initialPrepared, demoMode = false, demoInitialDocument, selfhostMode = false, rollbackEditor }: {
  authUser: AuthUser;
  boardSummary: BoardSummary;
  accountRole: AccountRole;
  isAppAdmin?: boolean;
  adminMaintenance?: boolean;
  adminInvisible?: boolean;
  onAdminInvisibleChange?:(value:boolean)=>void;
  globalRolePreview?:BoardRolePreview;
  onGlobalRolePreviewChange?:(role:"actual"|AccountRole)=>void;
  onBackToBoards: () => void;
  onLogout: () => void;
  onBoardChanged: (board: BoardSummary) => void;
  initialRemoteVersion?: number | null;
  initialPrepared?: {document:DocumentData;acknowledged:DocumentData;startedAt:number;documentReadyAt:number;localCacheFailed?:boolean;preserveLocalDraft?:boolean;permissionRecoveryHold?:boolean;tableRecoveryDrafts?:TableConflictDraft[];studyRecoveryDrafts?:StudyConflictDraft[];studyStaleResponses?:number};
  demoMode?: boolean;
  demoInitialDocument?:DocumentData;
  selfhostMode?: boolean;
  rollbackEditor?:LegacyRollbackEditor;
}) {

  const readBoardAsset=(id:string)=>(rollbackEditor?rollbackEditor.readAsset(id):getAsset(id,boardSummary.id));
  const remoteEnabled=!rollbackEditor&&!demoMode&&isRemoteBackendEnabled();
  // Real application services are independent of the legacy document writer.
  const realBoardUI=!demoMode;
  const discussionEnabled=!rollbackEditor&&((!demoMode&&(remoteEnabled||selfhostMode)));
  const documentSyncEnabled=!demoMode&&(remoteEnabled||selfhostMode);
  const historyEnabled=(documentSyncEnabled)&&!authUser.isGuest&&!rollbackEditor;
  useEffect(()=>{
    setSelfhostBoardMode(boardSummary.id,selfhostMode);
    return()=>setSelfhostBoardMode(boardSummary.id,false);
  },[boardSummary.id,selfhostMode]);
  const layoutEditing=!rollbackEditor&&!demoMode&&new URLSearchParams(window.location.search).get("layout-editor")==="1";
  const [rolePreview,setRolePreview]=useState<BoardRolePreview>(globalRolePreview);
  useEffect(()=>setRolePreview(globalRolePreview),[boardSummary.id,globalRolePreview]);
  const roleCapabilities=boardRoleCapabilities({
    preview:rolePreview,boardRole:boardSummary.role,accountRole,participantRole:boardSummary.participantRole,
    isAppAdmin,adminMaintenance:rolePreview==="actual"&&adminMaintenance,isGuest:authUser.isGuest===true
  });
  const [rollbackDenied,setRollbackDenied]=useState(false);
  const rollbackWriteBlocked=useRef(false);
  const {isStudent}=roleCapabilities;
  const canManageBoard=roleCapabilities.canManageBoard;
  const canCreateAssignments=roleCapabilities.canCreateAssignments;
  // Every save closure belongs to a single membership generation. A late
  // callback cannot become authorized merely because edit was regranted.
  const membershipWrite=useRef<{epoch:number;blocked:boolean;reconciling:boolean;role:BoardSummary["role"];
    participant:ReturnType<typeof participantRoleFor>;token:string|null;hold:Promise<boolean>|null;raw:string|null;archived:boolean}>({
    epoch:0,blocked:!!initialPrepared?.permissionRecoveryHold,reconciling:!!initialPrepared?.permissionRecoveryHold,
    role:boardSummary.role,participant:participantRoleFor(boardSummary.role,boardSummary.participantRole),token:null,hold:null,raw:null,archived:true});
  const [membershipRecovering,setMembershipRecovering]=useState(!!initialPrepared?.permissionRecoveryHold);
  const [membershipAttempt,setMembershipAttempt]=useState(0);
  const [membershipVolatileDraft,setMembershipVolatileDraft]=useState<string|null>(null);
  const membershipArchiveSealed=useRef(false);
  const membershipNoticeRetry=useRef<{epoch:number;reason:string;message:string;at:number}|null>(null);
  const membershipTransition=useRef<(rows:BoardPresenceUser[])=>void>(()=>{});
  const membershipRenderEpoch=membershipWrite.current.epoch;
  const membershipCanSend=()=>!membershipWrite.current.blocked&&membershipWrite.current.epoch===membershipRenderEpoch;
  const canEdit=roleCapabilities.canEdit&&!rollbackDenied&&!membershipRecovering&&!membershipWrite.current.blocked;
  // Legacy and native editors expose locks only to writable teaching roles.
  const canChangeObjectLocks=canEdit&&!isStudent;
  const canEditTable=canCreateAssignments;
  const canEditChecklist=canCreateAssignments;
  // Assistant mutations use the same permission and receipt gates as toolbar actions.
  const showBoardAi=canEdit&&(!demoMode);
  const canUseMathSubjects=canCreateAssignments;
  const canEditFrame=canEdit;
  const showAdminControls=(isAppAdmin)&&rolePreview==="actual";
  const [importBusy,setImportBusy]=useState(false);
  const canChangeBoardMetadata=canChangeSharedBoardMetadata({
    boardRole:boardSummary.role,participantRole:boardSummary.participantRole,planReadOnly:boardSummary.planReadOnly,
    canEdit,isStudent,isGuest:authUser.isGuest===true,showAdminControls,adminMaintenance
  });
  const isBoardOwner=boardSummary.role==="owner"&&boardSummary.ownerId===authUser.id;
  const canSaveTemplate=isBoardOwner && accountRole==="teacher" && !isStudent && !authUser.isGuest && (!demoMode) && !layoutEditing;
  const adminHidden = (showAdminControls) && adminInvisible;
  const toolAllowedForRole = (id:Tool) => (id!=="comment")&&(!demoMode||id!=="linkmedia")&&canUseBoardCreationTool(id,roleCapabilities);
  const structurallyLockedForStudent = (item:Item|undefined|null) =>
    !!item&&isStudentProtectedBoardObject(item.kind,roleCapabilities);
  const canTransformBoardObject=(item:Item|null|undefined)=>
    !!item&&(!isLockableBoardItem(item)||!item.locked)&&canTransformStudentBoardObject(item.kind,roleCapabilities);
  const canCropImage=(item:Item|null|undefined)=>
    canEdit&&canCropBoardImage(item,authUser.id,isStudent,isBoardOwner);
  const studentSelectionHasProtected = () => isStudent && selected.some(id=>structurallyLockedForStudent(itemsRef.current.find(item=>item.id===id)));
  const rejectStudentStructuralEdit = () => {
    if(!studentSelectionHasProtected()) return false;
    setNotice("Ученик может выполнять задание, но не изменять его конструкцию");
    return true;
  };
  const attachmentApprovalRef=useRef<AttachmentApprovalChannel|null>(null);
  const [attachmentRequests,setAttachmentRequests]=useState<AttachmentApprovalRequest[]>([]);
  const attachmentPendingBase="lektrus.attachment.pending."+boardSummary.id+"."+authUser.id;
  const attachmentDecisionBase="lektrus.attachment.decisions."+boardSummary.id+"."+authUser.id;
  const attachmentPendingKey=(rollbackEditor?.scope(attachmentPendingBase)??attachmentPendingBase);
  const attachmentDecisionKey=(rollbackEditor?.scope(attachmentDecisionBase)??attachmentDecisionBase);
  const [pendingAttachmentRequests,setPendingAttachmentRequests]=useState<AttachmentApprovalRequest[]>(()=>{
    try{
      const rows=JSON.parse(localStorage.getItem(attachmentPendingKey)??"[]");
      return Array.isArray(rows)?rows.filter((r:AttachmentApprovalRequest)=>r&&typeof r.requestId==="string"&&r.studentId===authUser.id&&
        typeof r.assetId==="string"&&Number.isFinite(r.sentAt)&&Date.now()-r.sentAt<86400000).slice(-100):[];
    }catch{return []}
  });
  const pendingAttachmentRef=useRef(new Map(pendingAttachmentRequests.map(r=>[r.requestId,r])));
  const [attachmentDecisions]=useState(()=>{
    try{
      const rows=JSON.parse(localStorage.getItem(attachmentDecisionKey)??"[]");
      return new Map<string,AttachmentApprovalResult>(Array.isArray(rows)?rows.slice(-200):[]);
    }catch{return new Map<string,AttachmentApprovalResult>()}
  });
  const pendingApprovals=useRef(new Map<string,AttachmentApprovalRequest>());
  const pendingApprovalHistory=useRef(new Map<string,Item>());
  const [attachmentRequestIndex,setAttachmentRequestIndex]=useState(0);
  useEffect(()=>{setAttachmentRequestIndex(index=>Math.max(0,Math.min(index,attachmentRequests.length-1)))},[attachmentRequests.length]);
  const pendingAttachmentStarted=useRef(new Map<string,number>());
  const updatePendingAttachments=()=>{
    const rows=[...pendingAttachmentRef.current.values()];
    setPendingAttachmentRequests(rows);
    try{localStorage.setItem(attachmentPendingKey,JSON.stringify(rows))}catch{}
  };
  const sendAttachmentRequest=(request:AttachmentApprovalRequest)=>{
    pendingAttachmentRef.current.set(request.requestId,request);
    pendingAttachmentStarted.current.set(request.requestId,Date.now());
    updatePendingAttachments();
    attachmentApprovalRef.current?.request(request);
  };
  const cancelPendingAttachmentRequest=(requestId:string)=>{
    pendingAttachmentStarted.current.delete(requestId);
    if(pendingAttachmentRef.current.delete(requestId))updatePendingAttachments();
  };
  const attachmentExists=(data:DocumentData|null,request:AttachmentApprovalRequest)=>
    !!data&&data.items.some(item=>(item.kind==="image"||item.kind==="pdf")&&item.assetId===request.assetId);
  const cacheAttachmentDecision=(result:AttachmentApprovalResult)=>{
    attachmentDecisions.set(result.requestId,result);
    while(attachmentDecisions.size>200){const oldest=attachmentDecisions.keys().next().value;if(oldest===undefined)break;attachmentDecisions.delete(oldest)}
    try{localStorage.setItem(attachmentDecisionKey,JSON.stringify([...attachmentDecisions]))}catch{}
  };
  const rememberAttachmentDecision=(request:AttachmentApprovalRequest,approved:boolean)=>{
    const result={requestId:request.requestId,studentId:request.studentId,approved,name:request.name};
    cacheAttachmentDecision(result);
    attachmentApprovalRef.current?.result(result);
  };
  const confirmAttachmentDecisions=(data:DocumentData)=>{
    // A lost result cannot leave an already visible, committed upload pending.
    for(const request of pendingAttachmentRef.current.values())
      if(attachmentExists(data,request))cancelPendingAttachmentRequest(request.requestId);
    for(const request of pendingApprovals.current.values()){
      if(request.durable||!attachmentExists(data,request))continue; // Native decisions are resolved by the server transaction.
      pendingApprovals.current.delete(request.requestId);
      rememberAttachmentDecision(request,true);
      setAttachmentRequests(current=>current.filter(x=>x.requestId!==request.requestId));
      setNotice(`Вложение «${request.name}» одобрено и добавлено на доску`);
    }
  };

  const [boardAiOpen,setBoardAiOpen]=useState(false);
  const [boardAiCollapsed,setBoardAiCollapsed]=useState(false);
  const boardAiWorkspace=useRef<HTMLElement>(null);
  const aiPanel=useBoardAiPanelLayout(boardAiOpen,boardAiCollapsed,boardAiWorkspace);
  const aiHistoryScroll=useRef<HTMLDivElement>(null),aiHistoryAtBottom=useRef(true);
  const [boardAiMode,setBoardAiMode]=useState<"assistant"|"assignment">("assistant");
  const [boardAssistantInput,setBoardAssistantInput]=useState("");
  const [boardAssistantBusy,setBoardAssistantBusy]=useState(false);
  const [boardAssistantMessages,setBoardAssistantMessages]=useState<{id:string;role:"user"|"assistant";text:string}[]>([]);
  const [boardAiSubject,setBoardAiSubject]=useState("");
  const [boardAiLevel,setBoardAiLevel]=useState<CurriculumAiLevel>("medium");
  const [boardAiCount,setBoardAiCount]=useState(6);
  const [boardAiTopic,setBoardAiTopic]=useState("");
  const [boardAiTool,setBoardAiTool]=useState<CurriculumAiTool>("assignment");
  const [boardAiDraft,setBoardAiDraft]=useState<BoardAiPreparedDraft|null>(null);
  const [boardAiError,setBoardAiError]=useState("");
  const [boardAiGenerating,setBoardAiGenerating]=useState(false);
  const aiScope=JSON.stringify([authUser.id,boardSummary.id,membershipRenderEpoch,rolePreview,canEdit,canCreateAssignments]);
  const aiScopeRef=useRef(aiScope);aiScopeRef.current=aiScope;
  const aiDraftScope=useRef("");
  const aiGeneration=useRef(0);
  const aiAssistantRun=useRef(0);
  const aiTutorDialogue=useRef<TutorDialogue|null>(null);
  const assistantClipboard=useRef<ClipboardSlot|null>(null);
  const pendingBoardAgentPlan=useRef<{prepared:BoardAgentReady;scope:string;permissions:string;view:string;localSettings:string;expires:number}|null>(null);
  const pendingExperiment=useRef<{item:Item;extraItem?:Item;subject?:"Химия";preview:string[];scope:string;epoch:number;baseline:string;selection:string;view:string;source?:{id:string;text:string;index?:number};imageFence?:()=>boolean;expires:number}|null>(null);
  const pendingObjectResponse=useRef<{prepared:Extract<ResponsePrepared,{status:"ready"}>;scope:string;expires:number}|null>(null);
  const aiAssistantInFlight=useRef(false);
  const aiGenerationInFlight=useRef(false);
  const ocrAbort=useRef<AbortController|null>(null);
  const ocrGeneration=useRef(0);
  const ocrSourceKeyRef=useRef("");
  const ocrCropUrl=useRef<string|null>(null);
  const ocrEnhancedUrl=useRef<string|null>(null);
  const ocrComparisonJob=useRef<object|null>(null);
  const ocrSourceRaster=useRef<{png:Uint8Array;options:{signal:AbortSignal;isCurrent:()=>boolean};cropUrl:string;formulaSource?:FormulaPhotoSource;original?:OcrResult;enhanced?:OcrResult;comparisonAttempted?:boolean;drafts:{original?:string;enhanced?:string}}|null>(null);
  const [ocrCompare,setOcrCompare]=useState<{status:"running"|"none"|"error"|"ready";cropUrl?:string;raw?:string}|null>(null);
  const ocrActiveFence=useRef<(()=>boolean)|null>(null);
  const ocrFenceTimer=useRef<ReturnType<typeof setInterval>|null>(null);
  const ocrReview=useRef<{result:OcrResult;options:{signal:AbortSignal;isCurrent:()=>boolean}}|null>(null);
  const [ocrView,setOcrView]=useState<{status:"running"|"review"|"error";text:string;confidence?:number;progress?:number;cropUrl?:string;raw?:string;checked?:boolean;formulaSource?:FormulaPhotoSource;candidate?:"original"|"enhanced"}|null>(null);
  const clearBoardOcr=()=>{
    ++ocrGeneration.current;ocrAbort.current?.abort();ocrAbort.current=null;ocrReview.current=null;ocrActiveFence.current=null;ocrSourceRaster.current=null;ocrComparisonJob.current=null;setOcrCompare(null);if(ocrEnhancedUrl.current){URL.revokeObjectURL(ocrEnhancedUrl.current);ocrEnhancedUrl.current=null;}
    if(ocrFenceTimer.current!==null){clearInterval(ocrFenceTimer.current);ocrFenceTimer.current=null;}
    if(ocrCropUrl.current){URL.revokeObjectURL(ocrCropUrl.current);ocrCropUrl.current=null;}setOcrView(null);
  };

  const discardAiDraft=()=>{
    ++aiGeneration.current;aiGenerationInFlight.current=false;
    aiDraftScope.current="";setBoardAiDraft(null);setBoardAiError("");setBoardAiGenerating(false);
  };
  const closeBoardAi=()=>{
    assistantClipboard.current=null;clearBoardOcr();
    ++aiAssistantRun.current;aiAssistantInFlight.current=false;aiTutorDialogue.current=null;pendingBoardAgentPlan.current=null;pendingObjectResponse.current=null;pendingExperiment.current=null;setBoardAssistantBusy(false);
    discardAiDraft();setBoardAiCollapsed(false);setBoardAiOpen(false);
  };
  const collapseBoardAi=()=>{
    // Ordinary prepared plans/drafts and conversation survive collapse. OCR
    // requires an actually visible source/review, not a hidden drawer token.
    if(ocrReview.current||ocrAbort.current||pendingExperiment.current?.imageFence){
      if(ocrView?.status==="running"||ocrView?.status==="review"||pendingExperiment.current?.imageFence)setNotice("Сверка изображения отменена при сворачивании помощника.");
      clearBoardOcr();if(pendingExperiment.current?.imageFence)pendingExperiment.current=null;
    }
    if(document.activeElement instanceof HTMLElement&&document.activeElement.closest(".board-ai-panel"))document.activeElement.blur();
    setBoardAiCollapsed(true);
  };
  const openBoardAi=()=>{
    if(!showBoardAi)return;
    if(boardAiOpen){setBoardAiCollapsed(false);return;}
    finishEdit();setBoardAiSubject(lectrisBoardOrganization.subject);setBoardAiMode("assistant");discardAiDraft();setBoardAiCollapsed(false);setBoardAiOpen(true);
  };
  useLayoutEffect(()=>{
    if(!boardAiOpen||boardAiCollapsed||!aiHistoryAtBottom.current)return;
    const node=aiHistoryScroll.current;if(node)node.scrollTop=node.scrollHeight;
  },[boardAiOpen,boardAiCollapsed,boardAssistantMessages.length,boardAssistantBusy,ocrView?.status]);
  const aiRenderedScope=useRef(aiScope);
  useLayoutEffect(()=>{
    // Clear private assistant state synchronously before paint, and never
    // render the previous scope's panel while this cleanup is pending.
    aiRenderedScope.current=aiScope;
    closeBoardAi();setBoardAssistantInput("");setBoardAssistantMessages([]);
    setBoardAiTopic("");setBoardAiSubject("");setBoardAiLevel("medium");setBoardAiCount(6);setBoardAiTool("assignment");
  },[aiScope]);

  const publicPresentation = !canEdit && new URLSearchParams(window.location.search).get("present")==="1";
  const [sharing, setSharing] = useState(false);
  const [historyOpen,setHistoryOpen]=useState(false);
  const [historyRows,setHistoryRows]=useState<BoardHistoryEntry[]>([]);
  const [historyBusy,setHistoryBusy]=useState(false);
  const [historyError,setHistoryError]=useState("");
  const [recentChanges,setRecentChanges]=useState<BoardHistoryEntry[]>([]);
  const [recentNewCount,setRecentNewCount]=useState(0);
  const [recentChangesOpen,setRecentChangesOpen]=useState(false);
  const [leavingBoard,setLeavingBoard]=useState(false);
  const historyVisitKey = "onlinerepetitor.history-seen." + authUser.id + "." + boardSummary.id;
  const [discussionOpen,setDiscussionOpen]=useState(false);
  const [chatOpen,setChatOpen]=useState(false);
  const [chatUnread,setChatUnread]=useState(0);
  const [discussionRows,setDiscussionRows]=useState<BoardCommentThread[]>([]);
  const [discussionBusy,setDiscussionBusy]=useState(false);
  const [discussionError,setDiscussionError]=useState("");
  const [discussionDraft,setDiscussionDraft]=useState("");
  const [discussionReplyTo,setDiscussionReplyTo]=useState<string|null>(null);
  const [discussionParticipants,setDiscussionParticipants]=useState<BoardCommentParticipant[]>([]);
  const [discussionFocusId,setDiscussionFocusId]=useState<string|null>(()=>new URLSearchParams(window.location.search).get("discussion"));
  const [presenceUsers, setPresenceUsers] = useState<BoardPresenceUser[]>([]);
  const presenceColors=useMemo(()=>participantColors(presenceUsers,boardSummary.ownerId),[presenceUsers,boardSummary.ownerId]);
  const [visitHistoryOpen,setVisitHistoryOpen]=useState(false);
  const visitPresenceMenuRef=useRef<HTMLDetailsElement>(null);
  const [visitRows,setVisitRows]=useState<BoardVisit[]>([]);
  const [visitLoading,setVisitLoading]=useState(false);
  const [visitError,setVisitError]=useState("");
  const loadVisitHistory=async()=>{setVisitLoading(true);setVisitError("");try{setVisitRows(await listBoardVisits(boardSummary.id))}catch(error){setVisitError(error instanceof Error?error.message:"Не удалось получить посещения")}finally{setVisitLoading(false)}};
  const visiblePresenceUsers = useMemo(() => adminHidden ? presenceUsers.filter((user) => user.userId !== authUser.id) : presenceUsers, [presenceUsers, adminHidden, authUser.id]);
  const [remoteCursorStore] = useState(createRemoteCursorStore);
  const [activeDrawingId,setActiveDrawingId]=useState<string|null>(null);
  const inkDiagnostics=useRef("подключается");
  const inkDiagnosticsElement=useRef<HTMLSpanElement|null>(null);
  const settingsInkDiagnosticsElement=useRef<HTMLSpanElement|null>(null);
  const setInkDiagnostics=useCallback((status:string)=>{
    inkDiagnostics.current=status;
    if(inkDiagnosticsElement.current)inkDiagnosticsElement.current.textContent=status;
    if(settingsInkDiagnosticsElement.current)settingsInkDiagnosticsElement.current.textContent=status;
  },[]);
  const attachInkDiagnostics=useCallback((element:HTMLSpanElement|null)=>{
    inkDiagnosticsElement.current=element;
    if(element)element.textContent=inkDiagnostics.current;
  },[]);
  const attachSettingsInkDiagnostics=useCallback((element:HTMLSpanElement|null)=>{
    settingsInkDiagnosticsElement.current=element;
    if(element)element.textContent=inkDiagnostics.current;
  },[]);
  const [developerSettingsOpen, setDeveloperSettingsOpen] = useState(false);
  const [controlSettingsOpen,setControlSettingsOpen]=useState(false);
  type ControlSettings={wheel:"scroll"|"zoom";zoomSpeed:number;panSpeed:number;invertZoom:boolean;horizontalShift:boolean};
  const defaultControlSettings:ControlSettings={wheel:"zoom",zoomSpeed:1,panSpeed:1,invertZoom:false,horizontalShift:true};
  const controlSettingsKey="lektrus.controls.v1."+authUser.id;
  const [controlSettings,setControlSettings]=useState<ControlSettings>(()=>{
    try{const v=JSON.parse(localStorage.getItem(controlSettingsKey)||"null") as Partial<ControlSettings>|null;
      return {wheel:v?.wheel==="scroll"?"scroll":defaultControlSettings.wheel,zoomSpeed:Math.max(.4,Math.min(3,Number(v?.zoomSpeed)||1)),panSpeed:Math.max(.4,Math.min(3,Number(v?.panSpeed)||1)),invertZoom:v?.invertZoom===true,horizontalShift:v?.horizontalShift!==false};
    }catch{return {...defaultControlSettings}}
  });
  useEffect(()=>{if(!realBoardUI)return;try{localStorage.setItem(controlSettingsKey,JSON.stringify(controlSettings))}catch{}},[controlSettingsKey,controlSettings,realBoardUI]);
  const controlSettingsRef=useRef(controlSettings);
  controlSettingsRef.current=controlSettings;
  const [developerPrefs, setDeveloperPrefs] = useState(readDeveloperPreferences);
  const {showInkDiagnostics,showBoardDiagnostics,showPerformanceDiagnostics} = developerPrefs;
  const diagnosticFps = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if(!showAdminControls||!showPerformanceDiagnostics)return;
    let frame=0,last=0,animation=0;
    const sample=(now:number)=>{
      if(!last)last=now;
      frame++;
      const elapsed=now-last;
      if(elapsed>=900){
        if(diagnosticFps.current)
          diagnosticFps.current.textContent=String(Math.round(frame*1000/elapsed));
        frame=0;last=now;
      }
      animation=requestAnimationFrame(sample);
    };
    animation=requestAnimationFrame(sample);
    return()=>cancelAnimationFrame(animation);
  },[showAdminControls,showPerformanceDiagnostics]);
  const changeRolePreview=(next:BoardRolePreview)=>{
    if(!isAppAdmin)return;

    end(true);setEditing(null);
    flushSave();
    setDeveloperSettingsOpen(false);
    setRolePreview(next);
    if(next!=="guest")onGlobalRolePreviewChange?.(next);
    // Do not carry a privileged active tool/editor into a restricted preview.
    setSelected([]);setTool("select");setSpace(false);setSharing(false);
    closeBoardAi();setImageCropEditorId(null);
    setGraphEditorId(null);setGraphDraft(null);setSchoolEditorItem(null);
    setBoardGeometryMode(null);setPendingMathItem(null);
    setChecklistEditorId(null);setQuizEditorId(null);setFlashcardEditorId(null);
    setTableEditorId(null);setFormulaEditorId(null);setFractionEditorId(null);
    setScienceEditorItem(null);setCircuitEditorItem(null);setAtomEditorItem(null);
    setPeriodicEditorItem(null);setChartEditorItem(null);setLinkMediaOpen(false);
    setSubjectToolsOpen(false);setSubjectBoardEditor(null);setPendingStudyItem(null);
    setNotice(next==="actual"?"Настоящая роль восстановлена":
      "Проверка роли: "+BOARD_ROLE_PREVIEW_LABELS[next]);
  };
  const changeDeveloperPref=(key:keyof typeof developerPrefs,value:boolean)=>{
    const next={...developerPrefs,[key]:value};
    setDeveloperPrefs(next);
    writeDeveloperPreferences(next);
  };
  useEffect(()=>{
    const update=()=>setDeveloperPrefs(readDeveloperPreferences());
    window.addEventListener("onlinerepetitor:developer-preferences",update);
    return()=>window.removeEventListener("onlinerepetitor:developer-preferences",update);
  },[]);
  const cursorChannel = useRef<BoardCursorChannel | null>(null);
  const viewControlChannel = useRef<BoardViewControlChannel | null>(null);
  const [followTeacher] = useState(false);
  const followTeacherRef = useRef(false);
  const teacherViewBroadcastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [remoteWork, setRemoteWork] = useState<Record<string, RemoteWorkState>>({});
  const workChannel = useRef<BoardWorkChannel | null>(null);
  const board = useRef<HTMLElement>(null);
  // Older images may have been saved in a padded frame. Read their decoded
  // aspect ratio once at the start of a resize, not on each pointer sample.
  const imageAspect=(item:Item)=>{
    const cropRatio=(item.imageCrop?.width??1)/(item.imageCrop?.height??1);
    if(item.imageSourceAspect)return item.imageSourceAspect*cropRatio;
    const img=board.current?.querySelector<HTMLImageElement>(`.board-object[data-object="${CSS.escape(item.id)}"] .media-image`);
    if(!img?.naturalWidth||!img.naturalHeight)return item.width/item.height;
    return img.naturalWidth/img.naturalHeight*cropRatio;
  };
  const selectionToolbarRef = useRef<HTMLDivElement>(null);
  const [selectionToolbarSize,setSelectionToolbarSize] = useState({width:0,height:0,boardWidth:0,boardHeight:0});
  const [boardViewportSize,setBoardViewportSize]=useState({width:0,height:0});
  const globalHandlersRef = useRef<{
    keyDown:(event:KeyboardEvent)=>void; keyUp:(event:KeyboardEvent)=>void; blur:()=>void;
    pointerUp:()=>void; pointerCancel:()=>void; closeContextMenu:(event:PointerEvent)=>void; pasteFromSystem:(event:ClipboardEvent)=>void;
  } | null>(null);
  const baseStorageKey = layoutEditing?boardStorageKey(INTERFACE_STUDIO_BOARD_ID):selfhostMode&&!demoMode?accountBoardStorageKey(boardStorageKey(boardSummary.id),authUser.id):boardStorageKey(boardSummary.id);
  const storageKey=(rollbackEditor?.scope(baseStorageKey)??baseStorageKey);
  // Camera preferences follow the authenticated viewer across cutover.
  // Never load the old working copy or replay an offline queue here.
  const viewerKey=accountBoardStorageKey(boardStorageKey(boardSummary.id),authUser.id);
  const viewStorageKey = (`${storageKey}.view`);
  const [initial] = useState(() => layoutEditing?
    {data:{version:1 as const,title:"Новая доска",view:{x:0,y:0,zoom:1},items:[] as Item[]},error:""}:
    demoInitialDocument?{data:demoInitialDocument,error:""}:
    initialPrepared?{data:initialPrepared.document,error:""}:loadInitial(storageKey,boardSummary.title));
  const [initialAcknowledged]=useState<DocumentData|null>(()=>{
    if(initialRemoteVersion===null)return null;
    if(initialPrepared&&!layoutEditing)return initialPrepared.acknowledged;
    try{
      if(selfhostMode&&!demoMode){
        const draft=readBoardDraft(localStorage.getItem(storageKey));
        return draft?draft.base:initial.data;
      }
      if(localStorage.getItem(storageKey+".pending-sync")==="1"){
        const base=localStorage.getItem(storageKey+".pending-base");
        return base?parseDocument(base):null;
      }
    }catch{return null;}
    return initial.data;
  });
  const [saveBlocked, setSaveBlocked] = useState(!!initial.error);
  const fileInput = useRef<HTMLInputElement>(null);
  const mediaInput = useRef<HTMLInputElement>(null);
  const [linkMediaOpen,setLinkMediaOpen]=useState(false);
  const [linkMediaUrl,setLinkMediaUrl]=useState("");
  const [linkMediaTitle,setLinkMediaTitle]=useState("");
  const [linkMediaEditId,setLinkMediaEditId]=useState<string|null>(null);
  const linkMediaBase=useRef<Item|null>(null);
  const [imageCropEditorId,setImageCropEditorId]=useState<string|null>(null);
  const imageCropApplyRef=useRef<(()=>Promise<void>)|null>(null);
  const imageCropApplyingRef=useRef(false);
  useEffect(()=>{
    if(!imageCropEditorId)return;
    const finishCropFromOutside=(event:PointerEvent)=>{
      const target=event.target;
      if(!(target instanceof Element))return;
      const objectId=target.closest<HTMLElement>("[data-object]")?.dataset.object;
      if(objectId===imageCropEditorId||target.closest(".inline-image-crop"))return;
      const applyCrop=imageCropApplyRef.current;
      if(!applyCrop||imageCropApplyingRef.current)return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation();
      imageCropApplyingRef.current=true;
      void applyCrop().finally(()=>{imageCropApplyingRef.current=false});
    };
    document.addEventListener("pointerdown",finishCropFromOutside,true);
    return()=>document.removeEventListener("pointerdown",finishCropFromOutside,true);
  },[imageCropEditorId]);
  const imageTapRef=useRef<{id:string;at:number;x:number;y:number}|null>(null);
  const [shapeType, setShapeType] = useState<ShapeType | null>(null);
  const [connectorStyle, setConnectorStyle] = useState<ConnectorStyle>("arrow");
  const [connectorWeight, setConnectorWeight] = useState(3);
  const [arrowHeadStyle,setArrowHeadStyle]=useState<ArrowHeadStyle>("triangle");
  const [arrowHeadSize,setArrowHeadSize]=useState(8);
  const [connectorRouting, setConnectorRouting] = useState<ConnectorRouting>("straight");
  const [notice, setNoticeState] = useState<{message:string;sequence:number;durationMs?:number}>(()=>{
    let message="";
    if(initialPrepared?.preserveLocalDraft)return {message:"Старый черновик сохранён отдельно. Открыта общая доска.",sequence:0};
    if(initialPrepared?.localCacheFailed)return {message:"Доска открыта. Не удалось сохранить копию в браузере. Проверьте свободное место.",sequence:0};
    if(initialPrepared?.studyStaleResponses)return {message:"Задание изменилось. Ответы к старой версии не перенесены.",sequence:0};
    try{if(!demoMode&&localStorage.getItem(storageKey+".recovery-backup"))
      message="Неподтверждённая старая копия сохранена отдельно; открыта актуальная общая доска.";}catch{}
    return {message,sequence:0};
  });
  const setNotice = useCallback((message: string,durationMs=3000) => {
    setNoticeState(previous => ({ message, sequence: previous.sequence + 1,durationMs }));
  }, []);
  useEffect(() => {
    if (!notice.message) return;
    const timer = window.setTimeout(() => {
      setNoticeState(current => current === notice ? { ...current, message: "" } : current);
    }, notice.durationMs??3000);
    return () => window.clearTimeout(timer);
  }, [notice]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [templatesOpen, setTemplatesOpen] = useState(false);
  const [templateTitle,setTemplateTitle]=useState("");
  const [templateDescription,setTemplateDescription]=useState("");
  const [templateCategory,setTemplateCategory]=useState("");
  const [templateBusy,setTemplateBusy]=useState(false);
  const [templateError,setTemplateError]=useState("");
  const [tableEditorId, setTableEditorId] = useState<string | null>(null);
  const tableSaveInFlight=useRef(false);
  const tableSaving=false;
  type TableDraft={rows:number;cols:number;cells:string[];rowIds?:string[];colIds?:string[];header:boolean;fontSize:number;align:"left"|"center"|"right";stripe:boolean;compact:boolean};
  const [tableDraft,setTableDraft]=useState<TableDraft|null>(null);
  const [tableModalConflict,setTableModalConflict]=useState<{id:string;message:string;archived:boolean}|null>(null);
  const [tableRecoveryDrafts,setTableRecoveryDrafts]=useState<TableConflictDraft[]>(()=>{
    try{return [...readTableConflictDrafts(viewerKey),...(initialPrepared?.tableRecoveryDrafts??[])];}
    catch{return initialPrepared?.tableRecoveryDrafts??[];}
  });
  const [tableRecoveryBlocked,setTableRecoveryBlocked]=useState(false);
  const [tableRecoveryHidden,setTableRecoveryHidden]=useState(false);
  const rememberTableConflicts=(drafts:TableConflictDraft[])=>{
    if(!drafts.length)return true;
    const saved=archiveTableConflictDrafts(viewerKey,drafts,undefined,createId);
    setTableRecoveryHidden(false);
    const signature=(d:TableConflictDraft)=>JSON.stringify([d.id,d.base,d.local,d.remote,d.reason]);
    setTableRecoveryDrafts(previous=>{
      const all=new Map(previous.map(d=>[signature(d),d]));
      for(const d of drafts)all.set(signature(d),d);
      return [...all.values()];
    });
    return saved;
  };
  const downloadTableRecovery=(drafts:readonly TableConflictDraft[])=>{
    if(!drafts.length)return;
    const blob=new Blob([JSON.stringify({version:1,drafts},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download="Lektrus-table-recovery.json";link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  const legacyTableIdentity=(!rollbackEditor);

  const [pendingStudyItem, setPendingStudyItem] = useState<Item | null>(null);
  const checklistSaving=useRef(false);
  const [checklistEditorId, setChecklistEditorId] = useState<string | null>(null);
  type ChecklistDraft={title:string;items:string[];done:boolean[];entryIds?:string[];fontSize:number;color:string};
  const [checklistDraft,setChecklistDraft]=useState<ChecklistDraft|null>(null);
  const [studyModalConflict,setStudyModalConflict]=useState<{id:string;message:string;archived:boolean;draft:StudyConflictDraft|null}|null>(null);
  const [studyRecoveryDrafts,setStudyRecoveryDrafts]=useState<StudyConflictDraft[]>(()=>{
    try{return [...readStudyConflictDrafts(viewerKey),...(initialPrepared?.studyRecoveryDrafts??[])];}
    catch{return initialPrepared?.studyRecoveryDrafts??[];}
  });
  const [studyRecoveryBlocked,setStudyRecoveryBlocked]=useState(false);
  const [studyRecoveryHidden,setStudyRecoveryHidden]=useState(false);
  const scalarRecoveryDrafts=studyRecoveryDrafts.some(d=>d.kind==="formula"||d.kind==="frame"||d.kind==="chart");
  const rememberStudyConflicts=(drafts:StudyConflictDraft[])=>{
    if(!drafts.length)return true;
    const saved=archiveStudyConflictDrafts(viewerKey,drafts,undefined,createId);
    setStudyRecoveryHidden(false);
    const signature=(d:StudyConflictDraft)=>JSON.stringify([d.id,d.base,d.local,d.remote,d.reason]);
    setStudyRecoveryDrafts(previous=>{
      const all=new Map(previous.map(d=>[signature(d),d]));
      for(const d of drafts)all.set(signature(d),d);
      return [...all.values()];
    });
    return saved;
  };
  const downloadStudyRecovery=(drafts:readonly StudyConflictDraft[])=>{
    if(!drafts.length)return;
    const blob=new Blob([JSON.stringify({version:1,drafts},null,2)],{type:"application/json"});
    const url=URL.createObjectURL(blob),link=document.createElement("a");
    link.href=url;link.download=drafts.some(d=>d.kind==="formula"||d.kind==="frame"||d.kind==="chart")?"Lektrus-editor-recovery.json":"Lektrus-study-recovery.json";link.click();
    window.setTimeout(()=>URL.revokeObjectURL(url),30000);
  };
  const legacyStudyIdentity=(!rollbackEditor);

  const [quizEditorId, setQuizEditorId] = useState<string | null>(null);
  const [quizDraft, setQuizDraft] = useState<{ question: string; options: string[]; correct: number; explanation: string; fontSize: number; color: string } | null>(null);
  const [flashcardEditorId, setFlashcardEditorId] = useState<string | null>(null);
  const [flashcardDraft, setFlashcardDraft] = useState<{ front: string; back: string; fontSize: number; color: string } | null>(null);
  const [studyOpen, setStudyOpen] = useState(false);
  const [studyTab, setStudyTab] = useState<"quiz"|"flashcards">("quiz");
  const [studyCardIndex, setStudyCardIndex] = useState(0);
  const [graphEditorId, setGraphEditorId] = useState<string | null>(null);
  const [graphPointEditId,setGraphPointEditId]=useState<string|null>(null);
  const [boardGeometryMode,setBoardGeometryMode]=useState<{id:string;mode:BoardGeometryMode;selected:number[];source:readonly BoardGeometryPoint[]}|null>(null);
  const [boardGeometryError,setBoardGeometryError]=useState("");
  const geometryCanvasTouch=useRef<{pointer:number;id:string;x:number;y:number}|null>(null);
  const lastGeometryCanvasTap=useRef<{id:string;x:number;y:number;clock:TouchTapClock}|null>(null);
  const coordinateDoubleTapUntil=useRef(0);
  const [scienceEditorItem,setScienceEditorItem]=useState<Item|null>(null);
  const provisionalChemistryBoards=useRef(new Set<string>());
  const provisionalChemistryWorksheets=useRef(new Set<string>());
  const provisionalSubjectTaskBoards=useRef(new Set<string>());
  const [subjectBoardEditor,setSubjectBoardEditor]=useState<{boardId:string;entryId:string;mode:"equation"|"task"}|null>(null);
  const [subjectBoardSolution,setSubjectBoardSolution]=useState<{boardId:string;entryId:string}|null>(null);
  const [schoolEditorItem,setSchoolEditorItem]=useState<Item|null>(null);
  const [circuitEditorItem,setCircuitEditorItem]=useState<Item|null>(null);
  const [periodicEditorItem,setPeriodicEditorItem]=useState<Item|null>(null);
  const [atomEditorItem,setAtomEditorItem]=useState<Item|null>(null);
  const [fractionEditorId, setFractionEditorId] = useState<string | null>(null);
  const [pendingMathItem,setPendingMathItem] = useState<Item|null>(null);
  const [chartEditorItem,setChartEditorItem] = useState<Item|null>(null);
  const [chartConflict,setChartConflict]=useState<{id:string;draft:StudyConflictDraft;archived:boolean;message:string}|null>(null);
  const [chartEditorEpoch,setChartEditorEpoch]=useState(0);
  const [graphDraft, setGraphDraft] = useState<GraphDraft|null>(null);
  const [formulaEditorId, setFormulaEditorId] = useState<string | null>(null);
  const [formulaDraft, setFormulaDraft] = useState<{ text: string; fontSize: number; color: string } | null>(null);
  const [formulaPaletteTab, setFormulaPaletteTab] = useState<FormulaPaletteTab>("basic");
  const [formulaHistory, setFormulaHistory] = useState<string[]>(() => { try { const v=JSON.parse(localStorage.getItem("onlinerepetitor.formula-history.v54")||"[]"); return Array.isArray(v)?v.slice(0,12):[] } catch { return [] } });
  const formulaInput = useRef<HTMLTextAreaElement>(null);
  const formulaWindow = useRef<HTMLDivElement>(null);
  const [frameNotesEditorId, setFrameNotesEditorId] = useState<string | null>(null);
  const [frameNotesDraft, setFrameNotesDraft] = useState("");
  const [scalarModalError,setScalarModalError]=useState<{id:string;message:string}|null>(null);
  const [presentationNotesOpen, setPresentationNotesOpen] = useState(false);
  const [presentation, setPresentation] = useState(() => new URLSearchParams(window.location.search).get("present")==="1");
  const [presentationFrameIndex, setPresentationFrameIndex] = useState(0);
  const [presentationSlidesOpen, setPresentationSlidesOpen] = useState(false);
  const [presentationLaser, setPresentationLaser] = useState(false);
  const [presentationLaserPos, setPresentationLaserPos] = useState<Point | null>(null);
  const [presentationSpotlight, setPresentationSpotlight] = useState(false);
  const [presentationSpotlightPos, setPresentationSpotlightPos] = useState<Point | null>(null);
  const [presentationSpotlightRadius, setPresentationSpotlightRadius] = useState(180);
  const [presentationElapsed, setPresentationElapsed] = useState(0);
  const [presentationTimerRunning, setPresentationTimerRunning] = useState(false);
  const [presentationTimerMode, setPresentationTimerMode] = useState<"elapsed" | "countdown">("elapsed");
  const [presentationCountdownTotal, setPresentationCountdownTotal] = useState(300);
  const [presentationCountdownRemaining, setPresentationCountdownRemaining] = useState(300);
  const [presentationBlackout, setPresentationBlackout] = useState(false);
  const [boardBackground,setBoardBackground]=useState<BoardBackground>(()=>normalizeBoardBackground(initial.data.background));
  const [backgroundMenuOpen,setBackgroundMenuOpen]=useState(false);
  const [backgroundMenuDetached,setBackgroundMenuDetached]=useState(false);
  // A personal background is viewport preference, never part of the shared board document.
  const personalBackgroundKey="lektrus.personal-background.v1."+authUser.id+"."+boardSummary.id;
  const [personalBackground,setPersonalBackground]=useState<BoardBackground|null>(()=>{
    if(!realBoardUI)return null;
    try{
      const raw=localStorage.getItem(personalBackgroundKey);
      return raw?normalizeBoardBackground(JSON.parse(raw)):null;
    }catch{return null}
  });
  // Only the board owner controls whether participants share the board background.
  // This flag travels with the board document, unlike each participant's local choice.
  const [backgroundIsShared,setBackgroundIsShared]=useState(initial.data.backgroundShared!==false);
  const visibleBoardBackground=backgroundIsShared?boardBackground:(personalBackground??boardBackground);
  const assistantBackgroundState=useRef<BackgroundState>({common:boardBackground,personal:personalBackground,shared:backgroundIsShared});
  const assistantBackgroundGeneration=useRef(0),nextAssistantBackground={common:boardBackground,personal:personalBackground,shared:backgroundIsShared};
  if(JSON.stringify(assistantBackgroundState.current)!==JSON.stringify(nextAssistantBackground))++assistantBackgroundGeneration.current;
  assistantBackgroundState.current=nextAssistantBackground;
  const backgroundAppearance=useMemo(()=>boardBackgroundAppearance(visibleBoardBackground),[visibleBoardBackground]);
  const canChangeBoardBackground=backgroundIsShared?canManageBoard:true;
  const updateBoardBackground=(patch:Partial<BoardBackground>)=>{
    if(!canChangeBoardBackground)return;
    if(backgroundIsShared){setBoardBackground(current=>normalizeBoardBackground({...current,...patch}));}
    else setPersonalBackground(current=>normalizeBoardBackground({...(current??boardBackground),...patch}));
  };
  const changeBackgroundSharing=(shared:boolean)=>{
    if(!canManageBoard)return;
    setBackgroundIsShared(shared);

    if(!shared && !personalBackground)setPersonalBackground(normalizeBoardBackground(boardBackground));
  };
  useEffect(()=>{
    if(!realBoardUI||backgroundIsShared||!personalBackground)return;
    try{localStorage.setItem(personalBackgroundKey,JSON.stringify(personalBackground))}catch{/* Storage blocked */}
  },[backgroundIsShared,personalBackground,personalBackgroundKey,realBoardUI]);
  const [previous, setPrevious] = useState<DocumentData | null>(() => {
    if(demoMode)return null;
    try {
      const raw = localStorage.getItem(storageKey + ".before-import");
      return raw ? parseDocument(raw) : null;
    } catch {
      return null;
    }
  });
  const [title, setTitle] = useState(initial.data.title);
  const [, setSaveStatus] = useState(
    initial.error || "Сохранено в браузере",
  );
  const [color, setColor] = useState("#5355c9"); // Keep connector/shape color independent.
  const [inkPreferences, setInkPreferences] = useState(() => readInkPreferences(authUser.id));
  // Per-user defaults apply to both existing and new boards, independently per tool.
  const penColor = inkPreferences.pen.color;
  const markerColor = inkPreferences.marker.color;
  const weight = inkPreferences.pen.size;
  const markerWeight = inkPreferences.marker.size;
  const setPenColor = (value: string) => setInkPreferences(current => withInkSetting(current, "pen", { color: value }));
  const setMarkerColor = (value: string) => setInkPreferences(current => withInkSetting(current, "marker", { color: value }));
  const setWeight = (value: number) => setInkPreferences(current => withInkSetting(current, "pen", { size: value }));
  const setMarkerWeight = (value: number) => setInkPreferences(current => withInkSetting(current, "marker", { size: value }));
  useEffect(() => { if(!demoMode)writeInkPreferences(authUser.id, inkPreferences); }, [authUser.id, inkPreferences]);
  const [eraserSize, setEraserSize] = useState(22);
  const agentInkSettingsRef=useRef({inkPreferences,eraserSize});
  useLayoutEffect(()=>{agentInkSettingsRef.current={inkPreferences,eraserSize};},[inkPreferences,eraserSize]);
  const [eraserMode,setEraserMode]=useState<EraserMode>("partial");
  const [snapEnabled, setSnapEnabled] = useState(false);
  const guideX=useRef<HTMLDivElement>(null);
  const guideY=useRef<HTMLDivElement>(null);
  // Smart guides are purely transient DOM decorations. Updating their React
  // state every animation frame forced the entire workspace to render while
  // an object was being dragged, even with a GPU-composited preview.
  const setDragGuides=(next:GuideState)=>{
    const x=guideX.current,y=guideY.current;
    if(x){
      if(next.x == null)x.style.display="none";
      else{x.style.left=`${next.x*viewRef.current.zoom+viewRef.current.x}px`;x.style.display="block";}
    }
    if(y){
      if(next.y == null)y.style.display="none";
      else{y.style.top=`${next.y*viewRef.current.zoom+viewRef.current.y}px`;y.style.display="block";}
    }
  };
  const clearGuides=()=>setDragGuides({});
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null);
  const [layersOpen, setLayersOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [commandPaletteQuery, setCommandPaletteQuery] = useState("");
  const [commandPaletteIndex, setCommandPaletteIndex] = useState(0);
  const [preview, setPreview] = useState<Item | null>(null);
  const [attachmentPreview,setAttachmentPreview]=useState<AttachmentPreview|null>(null);
  // The active tool belongs to THIS viewer/tab, not to the shared document
  // or a collaborator's presence/editor state. Restore it after remounts.
  const [editingTool, setToolState] = useState<Tool>(()=>readBoardSessionTool(boardSummary.id,authUser.id));
  const tool:Tool=canEdit?editingTool:"hand";
  const viewerToolRef = useRef(tool);
  // Persist before enqueueing React state: an incoming collaborator update
  // may remount the board BEFORE the queued React state updater runs.
  // The selected tool is never a shared board/presence field.
  const setTool: typeof setToolState = useCallback(next=>{
    if(!canEdit)return;
    const chosen=typeof next==="function"?next(viewerToolRef.current):next;

    viewerToolRef.current=chosen;
    writeBoardSessionTool(boardSummary.id,authUser.id,chosen);
    setToolState(chosen);
  },[boardSummary.id,authUser.id,canEdit,isStudent,true]);
  useLayoutEffect(()=>{
    viewerToolRef.current=tool;
    if(canEdit)writeBoardSessionTool(boardSummary.id,authUser.id,tool);
  },[boardSummary.id,authUser.id,tool,canEdit,true]);
  // Opening the shape palette does not arm a previously chosen figure.
  useEffect(() => { if (tool !== "shape") setShapeType(null); }, [tool]);
  const inkCursorElement=useRef<HTMLDivElement|null>(null);
  const moveInkCursor=(clientX:number,clientY:number,pointerType:string,target:EventTarget|null)=>{
    const indicator=inkCursorElement.current;
    if(!indicator)return;
    const clearInkReticle=()=>{
      indicator.style.visibility="hidden";
      board.current?.classList.remove("board-ink-cursor-visible");
    };
    // Board UI remains ordinary UI. The ink reticle belongs to the drawing
    // surface, not to text fields or embedded buttons.
    if((pointerType!=="mouse"&&pointerType!=="pen")||
       presentation||space||rightPointerActive||panning||
       (target instanceof Element&&target.closest("button,input,select,textarea,[role='button'],[role='slider'],[contenteditable='true'],[data-board-interactive]"))){
      clearInkReticle();return;
    }
    const rect=board.current?.getBoundingClientRect();
    if(!rect)return;
    indicator.style.transform=`translate3d(${clientX-rect.left}px,${clientY-rect.top}px,0)`;
    indicator.style.visibility="visible";
    board.current?.classList.add("board-ink-cursor-visible");
  };
  const [marqueeRect,setMarqueeRect] = useState<SelectionRect|null>(null);
  const [rightPointerActive,setRightPointerActive] = useState(false);
  const rightPress = useRef<{pointer:number;start:Point;dragged:boolean;domId?:string}|null>(null);
  const lectrisLayoutKey="lectris.board-layout.v1."+authUser.id+"."+(window.matchMedia?.("(pointer:coarse)").matches?"touch":"desktop");
  const [toolbarTouch,setToolbarTouch]=useState(()=>Capacitor.isNativePlatform()||window.matchMedia?.("(max-width: 1100px), (pointer: coarse)").matches===true);
  useEffect(()=>{
    const mq=window.matchMedia?.("(max-width: 1100px), (pointer: coarse)");
    if(!mq)return;
    const sync=()=>setToolbarTouch(Capacitor.isNativePlatform()||mq.matches);
    sync();mq.addEventListener?.("change",sync);return()=>mq.removeEventListener?.("change",sync);
  },[]);
  const toolbarDevice=toolbarTouch?"touch":"desktop";
  const toolbarPreview=isAppAdmin?rolePreview:"actual";
  const sharedToolbarKey=toolbarPreferenceKey(authUser.id,roleCapabilities.effectiveRole,toolbarDevice,toolbarPreview);
  // The supported tool subset differs between engines. Inherit the existing
  // layout on first use, but never overwrite Legacy pins with a filtered list.
  const lectrisToolbarKey=sharedToolbarKey;
  const legacyToolbarKey="lectris.toolbar.v2."+authUser.id+"."+accountRole+"."+(window.matchMedia?.("(pointer:coarse)").matches?"touch":"desktop");
  const availablePinnedTools=useMemo<Tool[]>(()=>tools.filter(t=>!["select","hand","lasso","formula","graph"].includes(t.id)&&toolAllowedForRole(t.id)).map(t=>t.id),[isStudent,canEdit,demoMode]);
  const lectrisDefaultPinned=useMemo<Tool[]>(()=>normalizeToolbarPins(toolbarTouch?TOOLBAR_DEFAULT_TOUCH:TOOLBAR_DEFAULT_DESKTOP,availablePinnedTools),[toolbarTouch,availablePinnedTools]);
  const [toolbarChoice,setToolbarChoice]=useState<{key:string;pinned:Tool[]}|null>(null);
  const lectrisPinned=useMemo<Tool[]>(()=>{
    if(!canEdit)return [];
    if(toolbarChoice?.key===lectrisToolbarKey)return normalizeToolbarPins(toolbarChoice.pinned,availablePinnedTools);
    try{
      const saved=JSON.parse((localStorage.getItem(lectrisToolbarKey))||"null");
      const legacy=toolbarPreview==="actual"&&roleCapabilities.effectiveRole===accountRole
        ?JSON.parse(localStorage.getItem(legacyToolbarKey)||"null"):null;
      return resolveToolbarPins(saved,legacy,lectrisDefaultPinned,availablePinnedTools);
    }catch{return lectrisDefaultPinned}
  },[canEdit,toolbarChoice,lectrisToolbarKey,sharedToolbarKey,false,legacyToolbarKey,toolbarPreview,roleCapabilities.effectiveRole,accountRole,lectrisDefaultPinned,availablePinnedTools]);
  const setLectrisPinned=(next:Tool[])=>{
    if(!canEdit)return;
    const pinned=normalizeToolbarPins(next,availablePinnedTools);
    setToolbarChoice({key:lectrisToolbarKey,pinned});
    if(realBoardUI)try{localStorage.setItem(lectrisToolbarKey,JSON.stringify({version:3,pinned}))}catch{}
  };
  const [lectrisCustomizeOpen,setLectrisCustomizeOpen]=useState(false);
  const lectrisTouchDockTools=useMemo<Tool[]>(()=>["select","lasso",...lectrisPinned],[lectrisPinned]);
  const [lectrisLayout,setLectrisLayout]=useState<"standard"|"lesson"|"focus">(()=>{
    try{const value=localStorage.getItem(lectrisLayoutKey);return value==="lesson"||value==="focus"?value:"standard"}catch{return"standard"}
  });
  useEffect(()=>{if(!realBoardUI)return;try{localStorage.setItem(lectrisLayoutKey,lectrisLayout)}catch{}},[lectrisLayoutKey,lectrisLayout,realBoardUI]);
  const lectrisPanelsKey="lectris.panels.v1."+authUser.id+"."+accountRole+"."+(window.matchMedia?.("(pointer:coarse)").matches?"touch":"desktop");
  const [lectrisPanelLayout,setLectrisPanelLayout]=useState<LectrisPanelLayout>(()=>readLectrisPanelLayout(lectrisPanelsKey));
  const [lectrisPanelSettingsOpen,setLectrisPanelSettingsOpen]=useState(false);
  useEffect(()=>{if(!realBoardUI)return;try{localStorage.setItem(lectrisPanelsKey,JSON.stringify(lectrisPanelLayout))}catch{}},[lectrisPanelsKey,lectrisPanelLayout,realBoardUI]);
  const lectrisSavedLayoutKey=lectrisToolbarKey.replace("lectris.toolbar.v3.","lectris.named-layouts.v2.");
  const sharedSavedLayoutKey=sharedToolbarKey.replace("lectris.toolbar.v3.","lectris.named-layouts.v2.");
  const legacySavedLayoutKey=legacyToolbarKey.replace("lectris.toolbar.v2.","lectris.named-layouts.v1.");
  const [savedLayoutChoice,setSavedLayoutChoice]=useState<{key:string;layouts:LectrisSavedLayout[]}|null>(null);
  const lectrisSavedLayouts=useMemo<LectrisSavedLayout[]>(()=>{
    if(savedLayoutChoice?.key===lectrisSavedLayoutKey)return savedLayoutChoice.layouts;
    try{
      const saved=localStorage.getItem(lectrisSavedLayoutKey);
      const legacy=toolbarPreview==="actual"&&roleCapabilities.effectiveRole===accountRole?localStorage.getItem(legacySavedLayoutKey):null;
      const parsed:unknown=JSON.parse(saved??legacy??"[]");
      if(!Array.isArray(parsed))return [];
      return parsed.filter((x):x is LectrisSavedLayout=>x!==null&&typeof x==="object"&&typeof x.id==="string"&&typeof x.name==="string"&&Array.isArray(x.pinned)&&(x.mode==="standard"||x.mode==="lesson"||x.mode==="focus")).slice(0,12)
        .map(p=>({...p,name:p.name.slice(0,40),pinned:normalizeToolbarPins(p.pinned,tools.map(t=>t.id))}));
    }catch{return []}
  },[savedLayoutChoice,lectrisSavedLayoutKey,sharedSavedLayoutKey,false,legacySavedLayoutKey,toolbarPreview,roleCapabilities.effectiveRole,accountRole]);
  const setLectrisSavedLayouts=(change:(previous:LectrisSavedLayout[])=>LectrisSavedLayout[])=>{
    if(!canEdit)return;
    const layouts=change(lectrisSavedLayouts);
    setSavedLayoutChoice({key:lectrisSavedLayoutKey,layouts});
    if(realBoardUI)try{localStorage.setItem(lectrisSavedLayoutKey,JSON.stringify(layouts))}catch{}
  };
  const [lectrisLayoutName,setLectrisLayoutName]=useState("");
  const saveLectrisLayout=()=>{
    const name=lectrisLayoutName.trim().slice(0,40);
    if(!name||!canEdit)return;
    const entry:LectrisSavedLayout={id:crypto.randomUUID(),name,mode:lectrisLayout,pinned:[...lectrisPinned],panels:{...lectrisPanelLayout}};
    setLectrisSavedLayouts(prev=>[...prev.slice(-11),entry]);
    setLectrisLayoutName("");
  };
  const applyLectrisSavedLayout=(entry:LectrisSavedLayout)=>{
    setLectrisLayout(entry.mode);
    setLectrisPinned(entry.pinned);
    if(entry.panels)setLectrisPanelLayout(normalizeLectrisPanelLayout(entry.panels));
  };


  const [lectrisBoardOrganization,setLectrisBoardOrganization]=useState(()=>{
    // The shared board document is the source of truth, not a per-user preference.
    // Legacy labels are migrated only by the board owner.
    const assigned=initial.data.subject;
    if(typeof assigned==="string")return {subject:normalizeLektrusSubject(assigned),group:""};
    if(selfhostMode&&initialRemoteVersion===null&&typeof boardSummary.initialSubject==="string")return {subject:normalizeLektrusSubject(boardSummary.initialSubject),group:""};
    if(boardSummary.role!=="owner")return {subject:"",group:""};
    try{
      const raw=JSON.parse(localStorage.getItem("lectris.board-organization.v1."+authUser.id)||"{}") as Record<string,{subject?:string;group?:string}>;
      const data=raw?.[boardSummary.id];
      return {subject:typeof data?.subject==="string"?normalizeLektrusSubject(data.subject):"",group:typeof data?.group==="string"?data.group:""};
    }catch{return {subject:"",group:""}}
  });
  const subjectCategories=["",...LEKTRUS_SCHOOL_SUBJECTS];
  const changeBoardSubject=(subject:string)=>{
    if(!canChangeBoardMetadata)return;
    const next={...lectrisBoardOrganization,subject:normalizeLektrusSubject(subject)};
    setLectrisBoardOrganization(next);

    // The self-hosted document save updates the shared catalogue in the same transaction.
    if(!demoMode&&!selfhostMode)queueLectrisBoardOrganization(authUser.id,boardSummary.id,next);
    // An untouched worksheet follows the classroom subject. The first written
    // exercise locks its subject and preserves the design and its editor types.
    const tone=subjectToneForSubject(next.subject);
    if(tone){
      const current=itemsRef.current;
      const updated=current.map(item=>isSubjectBoard(item)&&!subjectBoardLocked(item)&&boardTone(item)!==tone?
        {...item,graphFigureId:"subject-board-"+tone,text:subjectAccentPalette[tone].label+" · учебная доска",
          // Discard only empty, unsaved drafts from the former subject.
          subjectBoardEntries:(item.subjectBoardEntries??[]).filter(subjectBoardEntryFilled)}:item);
      if(updated.some((item,index)=>item!==current[index])){
        setSubjectBoardEditor(null);
        setSubjectBoardSolution(null);
        commit(updated);
      }
    }
  };
  const mathematicalSubjectTools=useMemo(()=>subjectToolsFor(lectrisBoardOrganization.subject)
    .filter(entry=>realBoardUI||entry.id.startsWith("subject-task-")),[lectrisBoardOrganization.subject,realBoardUI]);
  const [view, setView] = useState<View>(() => {
    if (!realBoardUI) return initial.data.view;
    try {
      const raw = localStorage.getItem(viewStorageKey)
        ;
      if (!raw) return initial.data.view;
      const saved = JSON.parse(raw) as Partial<View>;
      if (
        typeof saved.x === "number" && Number.isFinite(saved.x) &&
        typeof saved.y === "number" && Number.isFinite(saved.y) &&
        typeof saved.zoom === "number" && Number.isFinite(saved.zoom) &&
        saved.zoom >= 0.1 && saved.zoom <= 8
      ) return { x: saved.x, y: saved.y, zoom: saved.zoom };
    } catch {/* Fall back to the view stored in the board document. */}
    return initial.data.view;
  });
  const viewerPanFrame = useRef<number | null>(null);
  const viewerWheelTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  const viewerPendingPan = useRef<View | null>(null);
  const fastPanWorld = useRef<HTMLDivElement>(null);
  const minimapSvg = useRef<SVGSVGElement>(null);
  const minimapFrame = useRef<SVGRectElement>(null);
  const minimapDragExtent = useRef<MinimapRect | null>(null);
  const fastPanOverlay = useRef<HTMLDivElement>(null);
  // Screen-space selection handles and actions must follow compositor-only panning.
  const fastPanSelection = useRef<HTMLDivElement>(null);
  const fastPanBackground = useRef<HTMLDivElement>(null);
  // Stable portal host for rulers, set squares and protractors. Their
  // screen-space positions follow the same live camera delta as remote ink.
  const [instrumentViewportHost,setInstrumentViewportHost]=useState<HTMLDivElement|null>(null);
  const fastPanDirty = useRef(false);
  const panBoardBounds = useRef<{left:number;top:number}|null>(null);
  const viewRef = useRef(view);
  // Pointermove only schedules DOM camera transforms. No React render, ink
  // tile repaint, minimap marker reconstruction or object culling during a drag.
  const paintPendingPan = (next: View) => {
    if (fastPanWorld.current)
      fastPanWorld.current.style.transform=boardWorldTransform(next);
    if (fastPanOverlay.current)
      fastPanOverlay.current.style.transform=boardOverlayTransform(next,viewRef.current);
    if (fastPanSelection.current)
      fastPanSelection.current.style.transform=boardOverlayTransform(next,viewRef.current);
    if (instrumentViewportHost)
      instrumentViewportHost.style.transform=boardOverlayTransform(next,viewRef.current);
    // Moving the CSS gradient directly forced a full-screen
    // repaint every frame on Android. The repeating sheet can instead
    // translate by the remainder of a single grid period on the GPU.
    if (fastPanBackground.current)
      fastPanBackground.current.style.transform=boardGridTransform(next,viewRef.current);
    // The small SVG camera rectangle follows the live compositor camera;
    // the actual board and its hundreds of markers still do not rerender.
    paintMinimap(next);
    fastPanDirty.current=true;
  };
  const scheduleViewerPan = (next: View) => {
    viewerPendingPan.current = next;
    if (viewerPanFrame.current !== null) return;
    viewerPanFrame.current = requestAnimationFrame(() => {
      viewerPanFrame.current = null;
      const pending = viewerPendingPan.current;
      if (pending) paintPendingPan(pending);
    });
  };
  // Commit once at finger/mouse release, when the expensive React culling and
  // raster cache update can happen without blocking pointer event handling.
  const finishViewerPan = (cancel=false,restore?:View) => {
    if(viewerWheelTimer.current!==null){
      clearTimeout(viewerWheelTimer.current);
      viewerWheelTimer.current=null;
    }
    if (viewerPanFrame.current !== null) {
      cancelAnimationFrame(viewerPanFrame.current);
      viewerPanFrame.current=null;
    }
    const next=viewerPendingPan.current;
    viewerPendingPan.current=null;
    panBoardBounds.current=null;
    if (cancel) {
      // A cancelled gesture can restore the SAME React view object; explicitly
      // restore the DOM to prevent a stranded visual transform.
      const target=restore??viewRef.current;
      paintPendingPan(target);
      if (fastPanOverlay.current)fastPanOverlay.current.style.transform="none";
      if (fastPanSelection.current)fastPanSelection.current.style.transform="none";
      if (instrumentViewportHost)instrumentViewportHost.style.transform="none";
      if (fastPanBackground.current)fastPanBackground.current.style.transform="none";
      fastPanDirty.current=false;
      return;
    }
    if (next) {
      paintPendingPan(next);
      setView(next);
    }
  };
  // React has committed the final camera and rerendered its child layers.
  // Remove the temporary offset on remote cursors and live ink only now.
  useLayoutEffect(() => {
    if (!fastPanDirty.current || viewerPendingPan.current)return;
    if (fastPanOverlay.current)fastPanOverlay.current.style.transform="none";
    if (fastPanSelection.current)fastPanSelection.current.style.transform="none";
    if (instrumentViewportHost)instrumentViewportHost.style.transform="none";
    if (fastPanBackground.current)fastPanBackground.current.style.transform="none";
    fastPanDirty.current=false;
  }, [view]);
  useEffect(() => () => {
    if (viewerPanFrame.current !== null) cancelAnimationFrame(viewerPanFrame.current);
    if (viewerWheelTimer.current !== null) clearTimeout(viewerWheelTimer.current);
    viewerPendingPan.current = null;
  }, []);

  const viewSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastViewSerialized = useRef<string | null>(null);
  const [items, setItems] = useState<Item[]>(() => expandDocumentInk(initial.data));
  // The committed read side may advance while a local CAS is still outstanding.
  // Never feed projected peer items back into itemsRef, the save or undo model.
  const [committedProjection,setCommittedProjection]=useState<CommittedBoardProjection|null>(null);
  const [committedProjectionEquality]=useState<CommittedProjectionEqualityCache>(()=>new WeakMap());
  // Track actual locally removed permanent IDs independently of the write
  // baseline, including short-lived intermediate eraser fragments.
  const localInkDeletes=useRef(new Set<string>());
  const committedDisplayItems=useMemo(()=>committedProjection?
    syncBoundConnectors(projectCommittedBoardItems(committedProjection,items,localInkDeletes.current)):items,[committedProjection,items]);
  // This is a DOM commit, not a received packet or a write acknowledgement.
  // Distinguish the three in the journal when diagnosing a busy participant.
  useLayoutEffect(()=>{
    if(selfhostMode&&committedProjection)
      selfhostLogBoardSync(boardSummary.id,{event:"revision_presented",version:committedProjection.version});
  },[committedProjection,selfhostMode,boardSummary.id]);
  useEffect(()=>{
    if(imageCropEditorId&&(!canEdit||!canCropBoardImage(items.find(item=>item.id===imageCropEditorId),authUser.id,isStudent,isBoardOwner))){
      setImageCropEditorId(null);
      imageCropApplyRef.current=null;
    }
  },[items,imageCropEditorId,canEdit,authUser.id,isStudent,isBoardOwner]);
  // Realtime broadcasts are untrusted display-only previews until the sender
  // persists the change through the board's RLS-protected server RPC.
  const [remoteLiveItems,setRemoteLiveItems]=useState<Record<string,Item>>({});
  // Realtime transforms are visual-only targets until an authenticated board
  // revision confirms them. This prevents peers from seeing an object teleport
  // from its starting position to its final position after pointer release.
  type RemotePose=BoardObjectPose&{clientId:string;seq:number;updatedAt:number;finished:boolean};
  const [remoteObjectPoses,setRemoteObjectPoses]=useState<Record<string,RemotePose>>({});
  // Use current render evidence during any asynchronous selection readback,
  // not the render closure that originally processed the chat command.
  const selectionDisplayEvidence=useRef({committedDisplayItems,remoteLiveItems,remoteObjectPoses});
  selectionDisplayEvidence.current={committedDisplayItems,remoteLiveItems,remoteObjectPoses};
  useLayoutEffect(()=>{
    const slot=assistantClipboard.current;if(!slot)return;
    const shown=assistantContextItems(committedDisplayItems,true),visible=new Set(shown.map(item=>item.id));
    const touched=new Set([...Object.keys(remoteObjectPoses),...Object.keys(remoteLiveItems)]);
    // A live peer cover change can obscure a source before the durable revision arrives.
    if(committedDisplayItems.some(item=>item.kind==='cover'&&touched.has(item.id))||!clipboardSourceStillCurrent(slot,committedDisplayItems,visible,touched))assistantClipboard.current=null;
  },[committedDisplayItems,remoteObjectPoses,remoteLiveItems]);
  const remoteLiveBases=useRef(new Map<string,{item:Item;serialized:string}>());
  const pendingEditorBases=useRef(new Map<string,Item>());
  const modalEditorBase=useRef<Item|null>(null);
  const aiNativeDraftFence=useRef<{base:Item;epoch:number;id:string}|null>(null);
  const mergeModalPatch=(latest:Item,patch:Partial<Item>)=>{
    if(!canEdit||latest.locked||structurallyLockedForStudent(latest))return latest;
    const base=modalEditorBase.current;
    return base?.id===latest.id?mergeEditedValue(base,{...base,...patch},latest):{...latest,...patch};
  };
  const remoteLiveCleanup=useRef(new Map<string,ReturnType<typeof setTimeout>>());
  const itemsRef = useRef(items);
  // Child canvas layout effects and SVG commits precede this callback.
  useLayoutEffect(()=>{
    return;



  },[]);
  useEffect(()=>{
    return;


  },[notice.message,tool]);
  const detachedEditorOrigin=useRef<{base:Item;existing:boolean}|null>(null);
  const subjectAssistantFence=useRef<{base:Item;epoch:number}|null>(null);
  const markDetachedEditor=(item:Item)=>{
    const stored=itemsRef.current.find(candidate=>candidate.id===item.id);
    const base=stored??item;
    detachedEditorOrigin.current={base,existing:!!stored};subjectAssistantFence.current=null;
    return base;
  };
  const canOpenGraphContentEditor=(item:Item|null|undefined)=>
    canOpenStandaloneChemicalEditor(item,authUser.id,isStudent,isBoardOwner);
  const canEditFractionDefinition=(item:Item|null|undefined)=>canEdit&&
    canEditMathDefinition(item,authUser.id,isStudent,isBoardOwner);
  const openFractionEditor=(item:Item)=>{

    if(!canEditFractionDefinition(item)){setNotice("Редактирование дроби доступно преподавателю или её автору");return;}
    markDetachedEditor(item);setFractionEditorId(item.id);
  };
  const detachedEditorResult=(base:Item,next:Item,create:boolean,fields:readonly (keyof Item)[])=>{
    const origin=detachedEditorOrigin.current;
    const latest=itemsRef.current.find(candidate=>candidate.id===base.id);
    return mergeDetachedBoardItem(origin?.base.id===base.id?origin.base:base,next,latest,
      create&&origin?.base.id===base.id&&!origin.existing,fields);
  };
  const subjectAssistantEnabled=()=>canEdit&&!isStudent&&roleCapabilities.canUseTeacherTools&&!demoMode;
  const subjectAssistantTarget=(base:Item,strictBase:boolean)=>{
    const origin=detachedEditorOrigin.current,latest=itemsRef.current.find(item=>item.id===base.id);
    if(!subjectAssistantEnabled()||!membershipCanSend()||saveBlocked||boardResumePendingRef.current||layoutEditing||presentation||gesture.current||
       !origin||origin.base!==base||agentEditorEvidence.current.length!==1||agentEditorEvidence.current[0]!==base.id||
       (subjectAssistantFence.current&&(subjectAssistantFence.current.base!==base||subjectAssistantFence.current.epoch!==membershipWrite.current.epoch)))return false;
    if(!latest)return !origin.existing&&!base.locked&&!base.hidden;
    const rendered=renderedObjectResponseTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,base.id);
    return origin.existing&&latest.kind===base.kind&&latest.graphFigureId===base.graphFigureId&&!latest.locked&&!latest.hidden&&!remoteEditorFor(base.id)&&
       !!rendered&&JSON.stringify(rendered)===JSON.stringify(latest)&&agentSelectionRef.current.length===1&&agentSelectionRef.current[0]===base.id&&
       (!strictBase||JSON.stringify(latest)===JSON.stringify(base));
  };
  const subjectAssistantStage=(base:Item)=>{
    if(!subjectAssistantTarget(base,true))return false;
    subjectAssistantFence.current={base,epoch:membershipWrite.current.epoch};return true;
  };
  const subjectAssistantSaveAllowed=(base:Item)=>{
    if(!subjectAssistantFence.current)return true;
    if(subjectAssistantTarget(base,true))return true;
    setNotice("Объект или права изменились после команды помощника. Черновик оставлен открытым.");return false;
  };
  const saveDetachedEditor=(base:Item,next:Item,create:boolean,fields:readonly (keyof Item)[])=>{
    if(!canEdit||!membershipCanSend()||boardResumePendingRef.current||!subjectAssistantSaveAllowed(base))return false;
    const result=detachedEditorResult(base,next,create,fields);
    if(!result){setNotice("Объект удалён или заблокирован другим участником");return false;}
    const current=itemsRef.current;
    const previous=current.find(item=>item.id===result.id);
    const expected=stampNewBoardItemAuthors(current,[result],authUser.id)[0];
    if(!commit(previous?current.map(item=>item.id===result.id?expected:item):[...current,expected])&&JSON.stringify(previous)!==JSON.stringify(expected))return false;
    if(!acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===result.id),expected)){setNotice("Сохранение не подтверждено локально.");return false;}
    return true;
  };
  const scienceEditorFields=(base:Item,next:Item)=>
    [...new Set([...Object.keys(base),...Object.keys(next)])].filter(key=>key==="text"||key.startsWith("graph")||key.startsWith("science")) as (keyof Item)[];
  // Only ACKed document versions may be advertised to peers. No geometry overlay.
  const committedInkHint=useRef<((version:number)=>void)|null>(null);
  const [getCurrentItemIndex] = useState(()=>createCurrentItemIndex<Item>());
  const eraserSession = useRef<{id:string;pointer:number;last:Point;weight:number;path:Point[];mode:EraserMode;before:Item[];changed:boolean}|null>(null);
  const eraserCursorElement = useRef<HTMLDivElement>(null);
  const inkPaintFrame=useRef<number|null>(null);
  const inkCheckpointTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const inkLastBackup=useRef(0);
  const inkLastCheckpoint=useRef(0);
  const inkPipeline=useRef<{gesture:string;offer:(data:DocumentData)=>boolean}|null>(null);
  const lastInkGesture=useRef<string|null>(null);
  const coveredEraseRoots=useRef(new Map<string,Set<string>>());
  const lastInkCursor=useRef<{gesture:string;cursor:InkCommitCursor}|null>(null);
  const pendingCommittedCursors=useRef(new Map<string,{version:number;cursor:SelfhostCommittedCursor}>());
  const validatedRemoteItems=useRef<RealtimeItemCache>(new WeakMap());
  const validatedLocalItems=useRef<RealtimeItemCache>(new WeakMap());
  const setLiveEraserCursor=(x:number,y:number,pointerType:string,pressed=false)=>{
    const el=eraserCursorElement.current;
    if(!el)return;
    // A finger has no hover position. Only show its footprint during an
    // actual erase, then retire it on release rather than leaving a ghost.
    if(pointerType==="touch"&&!pressed){el.style.visibility="hidden";return;}
    if(pointerType!=="touch"&&pointerType!=="mouse"&&pointerType!=="pen"){
      el.style.visibility="hidden";return;
    }
    el.style.transform=`translate3d(${x}px,${y}px,0) translate(-50%,-50%)`;
    el.style.visibility="visible";
  };
  const displayFrame = useRef<number | null>(null);
  const pendingDisplayItems = useRef<Item[] | null>(null);
  const gesturePaintFrame = useRef<number | null>(null);
  // Pointer devices emit hundreds of motion samples per second. During
  // object transforms only the LAST sample in each display frame matters.
  // Ink is deliberately never coalesced here: its complete stroke path must
  // continue to be recorded at native event frequency.
  const objectTransformFrame=useRef<number|null>(null);
  const pendingObjectTransform=useRef<Pick<PE<HTMLElement>,
    "pointerId"|"clientX"|"clientY"|"altKey"|"shiftKey">|null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const agentSelectionRef=useRef(selected);agentSelectionRef.current=selected;

  const [lectrisInspectorOpen,setLectrisInspectorOpen]=useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const objectEditorOpen = Boolean(
    editing ||
    imageCropEditorId ||
    linkMediaOpen ||
    tableEditorId ||
    checklistEditorId ||
    quizEditorId ||
    flashcardEditorId ||
    graphEditorId ||
    chartEditorItem ||
    formulaEditorId ||
    frameNotesEditorId
  );
  // Evidence from real React editor state, not the requested action or a
  // staged assumption. A modal/draft is never counted as a saved lesson.
  const agentEditorEvidence=useRef<string[]>([]);
  agentEditorEvidence.current=[editing,imageCropEditorId,linkMediaOpen?linkMediaEditId:null,tableEditorId,checklistEditorId,quizEditorId,flashcardEditorId,graphEditorId,chartEditorItem?.id,formulaEditorId,frameNotesEditorId,fractionEditorId,scienceEditorItem?.id,schoolEditorItem?.id,circuitEditorItem?.id,periodicEditorItem?.id,atomEditorItem?.id,subjectBoardEditor?`${subjectBoardEditor.boardId}:${subjectBoardEditor.entryId}`:null].filter((v):v is string=>typeof v==="string");
  const aiNativeModalOpen=!!(linkMediaOpen||tableEditorId||checklistEditorId||quizEditorId||flashcardEditorId||graphEditorId||chartEditorItem||formulaEditorId||frameNotesEditorId||fractionEditorId||scienceEditorItem||schoolEditorItem||circuitEditorItem||periodicEditorItem||atomEditorItem||subjectBoardEditor);
  useLayoutEffect(()=>{if(boardAiOpen&&aiNativeModalOpen&&!aiAssistantInFlight.current)closeBoardAi();},[boardAiOpen,aiNativeModalOpen,boardAssistantBusy]);
  const [draft, setDraft] = useState("");
  const draftRef = useRef("");
  const textEditSession=useRef<TextEditSession|null>(null);
  const editor = useRef<HTMLTextAreaElement>(null);
  const [space, setSpace] = useState(false);
  const [path, setPath] = useState<Point[]>([]);
  const [panning, setPanning] = useState(false);
  const touchPoints = useRef(new Map<number, Point>());
  const pinchState = useRef<{ distance:number; center:Point; view:View } | null>(null);
  const consumedTouchIds=useRef(new Set<number>());
  const pinchSelectionSnapshot=useRef<string[]|null>(null);
  const suppressTouchClickUntil=useRef(0);
  const [mobileToolsOpen,setMobileToolsOpen]=useState(false);
  const [subjectToolsOpen,setSubjectToolsOpen]=useState(false);
  const [subjectToolsAnchor,setSubjectToolsAnchor]=useState<HTMLElement|null>(null);
  useEffect(()=>{if(!canUseMathSubjects){setSubjectToolsOpen(false);setSubjectToolsAnchor(null)}},[canUseMathSubjects]);
  const toggleSubjectTools=(anchor:HTMLElement)=>{if(!canUseMathSubjects)return;setSubjectToolsAnchor(anchor);setSubjectToolsOpen(open=>!open);setMobileToolsOpen(false);setDesktopToolsExpanded(false)};
  const [colorMenuOpen,setColorMenuOpen]=useState(false);
  // "Ещё" is a transient floating menu, not a persistent expansion of the rail.
  const [desktopToolsExpanded,setDesktopToolsExpanded]=useState(false);
  const [desktopToolSection,setDesktopToolSection]=useState("create");
  useTransientMenuDismissal(()=>[
    ...(mobileToolsOpen?[{roots:menuRoots(".mobile-tools-more",".mobile-tools-sheet"),close:()=>setMobileToolsOpen(false)}]:[]),
    ...(backgroundMenuOpen?[{roots:menuRoots(".lektrus-background-anchor","#lektrus-background-settings",".lektrus-background-menu-entry"),close:()=>setBackgroundMenuOpen(false)}]:[]),
    ...(colorMenuOpen?[{roots:menuRoots(".object-color-menu"),close:()=>setColorMenuOpen(false)}]:[]),
    ...(contextMenu?[{roots:menuRoots("[data-context-menu]"),close:()=>setContextMenu(null)}]:[]),
  ],true);
  const desktopToolSections=[{id:"create",label:"Текст",icon:"section-create" as IconName,ids:["text","sticky","frame"] as Tool[]},{id:"shapes",label:"Фигуры",icon:"section-shapes" as IconName,ids:["shape","connector"] as Tool[]},{id:"data",label:"Таблицы и диаграммы",icon:"section-data" as IconName,ids:["table","graph"] as Tool[]},{id:"assignments",label:"Задания",icon:"section-assignments" as IconName,ids:["checklist","quiz","flashcard","cover"] as Tool[]},{id:"media",label:"Фото, PDF и видео",icon:"section-media" as IconName,ids:["media","linkmedia"] as Tool[]}].map(group=>demoMode&&group.id==="media"?{...group,label:"Фото / PDF"}:group);
  const adaptiveToolbarRef=useAdaptiveBoardToolbar(desktopToolsExpanded,desktopToolSection+":"+lectrisPinned.join(","));
  useEffect(()=>{if(!canEdit){setSelected([]);setEditing(null);setContextMenu(null);setMobileToolsOpen(false);setDesktopToolsExpanded(false);setLectrisCustomizeOpen(false);setLectrisInspectorOpen(false);setCommandPaletteOpen(false);setSpace(false)}},[canEdit]);
  const [isCoarsePointer,setIsCoarsePointer]=useState(()=>window.matchMedia?.("(pointer: coarse)").matches===true);
  const touchEditorViewport=isCoarsePointer||Capacitor.isNativePlatform();
  useLayoutEffect(()=>{
    if(!touchEditorViewport||!formulaEditorId||!formulaWindow.current)return;
    return fitMobileEditorViewport(formulaWindow.current);
  },[touchEditorViewport,formulaEditorId]);
  useTouchBoardMenuViewport(isCoarsePointer||Capacitor.isNativePlatform());
  useEffect(()=>{const mq=window.matchMedia?.("(pointer: coarse)");if(!mq)return;const sync=()=>setIsCoarsePointer(mq.matches);sync();mq.addEventListener?.("change",sync);return()=>mq.removeEventListener?.("change",sync)},[]);
  useEffect(()=>{
    const element=board.current;if(!element)return;
    const update=()=>{const rect=element.getBoundingClientRect();setBoardViewportSize(current=>Math.abs(current.width-rect.width)<1&&Math.abs(current.height-rect.height)<1?current:{width:rect.width,height:rect.height})};
    update();
    if(typeof ResizeObserver==="undefined"){window.addEventListener("resize",update);return()=>window.removeEventListener("resize",update)}
    const observer=new ResizeObserver(update);observer.observe(element);return()=>observer.disconnect();
  },[boardSummary.id]);
  useEffect(()=>{
    if(!isCoarsePointer||window.parent!==window)return;
    // Never force browser fullscreen: Android/Chrome may create a persistent
    // "copy this app URL" notification for that app-like fullscreen session.
    // Installed PWA can lock orientation without entering browser fullscreen.
    if(!window.matchMedia?.("(display-mode: standalone)").matches)return;
    let cancelled=false;
    const lockLandscape=async()=>{
      try{
        const orientation=screen.orientation as {lock?:(orientation:"landscape")=>Promise<void>};
        if(!cancelled&&orientation?.lock)await orientation.lock("landscape");
      }catch{/* Manifest orientation remains the fallback for installed PWA. */}
    };
    void lockLandscape();
    return()=>{cancelled=true};
  },[isCoarsePointer]);
  const installState=usePwaInstall();
  const [online,setOnline]=useState(()=>navigator.onLine);
  const [updateReady,setUpdateReady]=useState<ServiceWorkerRegistration|null>(null);
  const gesture = useRef<Gesture | null>(null);
  // The large React object tree stays still while an ordinary selected
  // object travels. Keep only DOM targets and original poses for this gesture.
  const compositorDrag=useRef<{
    gesture:Gesture;selected:Set<string>;linked:Set<string>;elements:HTMLElement[];
    liveBases:BoardObjectPose[];deformed:ConnectorDragTarget<Item>[];
    deformedById:Map<string,Item>;dx:number;dy:number;
  }|null>(null);
  const compositorRotation=useRef<{
    gesture:Gesture;id:string;base:Item;element:HTMLElement;
    outline:HTMLElement;origin:string;rotation:number;
  }|null>(null);
  const compositorGroupRotation=useRef<{
    gesture:Gesture;targets:GroupRotationTarget<Item>[];
    frame:HTMLElement;bounds:Bounds;poses:Item[];
    delta:number;
  }|null>(null);
  const compositorResize=useRef<{
    gesture:Gesture;targets:ResizePreviewTarget<Item>[];
    frame:HTMLElement;poses:Item[];
  }|null>(null);
  // The capture phase starts drags even when a nested lesson widget stops
  // pointerdown/pointermove bubbling. Track the owning pointer to consume
  // movement and release exactly once, without stealing active controls.
  const inertSurfaceDragPointer=useRef<number|null>(null);
  const gestureOriginCache=useRef(new WeakMap<Gesture,Map<string,string>>());
  const gestureIndices=useRef(new WeakMap<Gesture,number[]>());
  const getGestureOrigins=(g:Gesture)=>{
    let origins=gestureOriginCache.current.get(g);
    if(!origins){
      const ids=new Set(g.ids);
      origins=new Map();
      const indices:number[]=[];
      // Capture indexes ONCE, not a whole-board scan at every animation frame.
      g.before.forEach((item,index)=>{
        // A connected arrow must follow the object it is attached to on the
        // other screen too, not teleport after the final server document.
        const linked=item.kind==="connector"&&(
          !!item.connectorStartBinding&&ids.has(item.connectorStartBinding.itemId)||
          !!item.connectorEndBinding&&ids.has(item.connectorEndBinding.itemId));
        if(ids.has(item.id)||linked){
          origins!.set(item.id,objectPoseOrigin(item));indices.push(index);
        }
      });
      gestureOriginCache.current.set(g,origins);
      gestureIndices.current.set(g,indices);
      // The local pointer always wins over an old remote visual hint.
      setRemoteObjectPoses(current=>{
        const stale=[...origins!.keys()].filter(id=>current[id]);
        if(!stale.length)return current;
        const next={...current};for(const id of stale)delete next[id];
        return next;
      });
    }
    return origins;
  };
  const toBoardObjectPose=(item:Item,origin:string):BoardObjectPose=>({
    id:item.id,x:item.x,y:item.y,width:item.width,height:item.height,
    rotation:item.rotation??0,origin,
    ...(item.kind==="connector"?{
      connectorStart:item.connectorStart,connectorEnd:item.connectorEnd
    }:{}),
  });
  // Selection pointers use browser-native SVG cursors; update an imperative
  // style variable only when the interaction state changes. Never rerender the
  // (potentially very large) whiteboard just because the mouse moved.
  const syncSelectionCursor=(target:EventTarget|null,pointerType:string)=>{
    if(tool!=="select"||pointerType==="touch"||presentation||space||rightPointerActive||panning){
      clearBoardSelectionCursor(board.current);
      return;
    }
    const active=gesture.current;
    const state=active?selectionCursorForGesture(active.mode,Boolean(active.dragging),active.handle):null;
    applyBoardSelectionCursor(board.current,state??selectionCursorForTarget(target instanceof Element?target:null));
  };
  useEffect(()=>{
    board.current?.classList.remove("board-ink-cursor-visible");
    if(inkCursorElement.current)inkCursorElement.current.style.visibility="hidden";
    if(tool==="select")applyBoardSelectionCursor(board.current,"idle");
    else clearBoardSelectionCursor(board.current);
    return()=>clearBoardSelectionCursor(board.current);
  },[tool]);
  const previousInteractionTool=useRef(tool);

  useEffect(()=>{const sync=()=>setOnline(navigator.onLine);const update=((e:Event)=>setUpdateReady((e as CustomEvent<{registration:ServiceWorkerRegistration}>).detail.registration)) as EventListener;window.addEventListener("online",sync);window.addEventListener("offline",sync);window.addEventListener("or-sw-update",update);return()=>{window.removeEventListener("online",sync);window.removeEventListener("offline",sync);window.removeEventListener("or-sw-update",update)}},[]);
  const applyUpdate=()=>{if(!updateReady?.waiting)return;window.dispatchEvent(new Event("lektrus:apply-update"));updateReady.waiting.postMessage({type:"SKIP_WAITING"})};
  const installApp=()=>pwaInstall.requestInstall();
  const clipboard = useRef<Item[]>([]);
  // Initial ink is already expanded in items state.
  const history = useRef<Item[][]>([items]);
  const index = useRef(0);
  // The pupil's own operations survive incoming collaborator snapshots.
  // Every participant on a shared board needs a local action history that
  // survives server revisions; snapshot history remains for offline/demo.
  const usePersonalUndo=documentSyncEnabled||(isStudent&&!isBoardOwner);
  const personalHistory=useRef<{entries:PersonalBoardEdit[];cursor:number}>({entries:[],cursor:0});
  const personalUndoAvailable=()=>(personalHistory.current.cursor>0);
  const personalRedoAvailable=()=>(personalHistory.current.cursor<personalHistory.current.entries.length);

  const [fingerprintReader]=useState(createDocumentFingerprintReader);
  type WorkPhase="fingerprint"|"draft_serialize"|"revision_receive"|"eraser_geometry"|"eraser_frame"|"eraser_finish"|"ink_raster"|"long_task";
  const workSamples=useRef(new Map<WorkPhase,{count:number;max:number;total:number}>());
  const recordBoardWork=useCallback((phase:WorkPhase,elapsed:number)=>{
    if(!selfhostMode||document.hidden||elapsed<8)return;
    const previous=workSamples.current.get(phase)??{count:0,max:0,total:0};
    previous.count++;previous.max=Math.max(previous.max,elapsed);previous.total+=elapsed;
    workSamples.current.set(phase,previous);
  },[selfhostMode]);
  const reportInkRasterWork=useCallback((elapsed:number)=>recordBoardWork("ink_raster",elapsed),[recordBoardWork]);
  const measureBoardWork=<T,>(phase:WorkPhase,run:()=>T):T=>{
    if(!selfhostMode)return run();
    const started=performance.now();
    try{return run();}finally{recordBoardWork(phase,performance.now()-started);}
  };
  const documentFingerprint=(data:DocumentData)=>measureBoardWork("fingerprint",()=>fingerprintReader(data));
  const sharedBoardFingerprint=documentFingerprint;
  const snapshot = useRef<DocumentData | null>(null);
  const cleanRemoteSnapshot=useRef<DocumentData|null>(null);
  const remoteBackupTimer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const pendingRemoteBackup=useRef<DocumentData|null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Automatic thermodynamic ticks should not each create a megabyte-scale
  // board version or displace actual teacher actions from undo history.
  const labSimulationOnly = useRef(false);
  const labCheckpointStartedAt = useRef<number|null>(null);
  const lastLocalSerialized = useRef<string | null>(null);
  const [localDraftSerializer]=useState(()=>createBoardDraftSerializer());
  const localBackupValid = useRef(!initialPrepared?.localCacheFailed);
  const localBackupSample=useRef<{local_backup_chars:number;local_backup_write_ms:number;local_backup_failed:boolean}|null>(null);
  const localBackupGeneration=useRef(0);
  const localBackupPending=useRef<Promise<boolean>|null>(null);
  const journalActivity=useRef<()=>void>(()=>{});
  // Never overwrite the sole unarchived recovery draft.
  const preserveLocalDraft=!!initialPrepared?.preserveLocalDraft&&!membershipArchiveSealed.current;
  const writeLocalWorkingCopy=(serialized:string,confirmedReadOnly=false)=>{
    if(membershipWrite.current.reconciling||!confirmedReadOnly&&!membershipCanSend())return;
    const started=performance.now();
    const report=(failed:boolean)=>{
      if(selfhostMode)localBackupSample.current={
        local_backup_chars:Math.min(100_000_000,serialized.length),
        local_backup_write_ms:Math.max(0,Math.round(performance.now()-started)),local_backup_failed:failed};
    };
    if(preserveLocalDraft){
      localBackupValid.current=false;report(true);
      throw new Error("Старая локальная копия защищена от перезаписи.");
    }
    if(selfhostMode&&!layoutEditing&&!demoMode){
      const generation=++localBackupGeneration.current;
      localBackupValid.current=false;
      const pending=writeScopedBoardCache(storageKey,serialized);
      localBackupPending.current=pending;
      void pending.then(ok=>{
        if(localBackupGeneration.current!==generation)return;
        localBackupPending.current=null;localBackupValid.current=ok;report(!ok);
        // Retry the latest failed backup on a later save, not an obsolete
        // superseded write. Never delay the network writer for IndexedDB.
        if(!ok)lastLocalSerialized.current=null;
      });
      return;
    }
    try{
      localStorage.setItem(storageKey,serialized);
      localBackupValid.current=true;report(false);
    }catch(error){localBackupValid.current=false;report(true);throw error;}
  };
  // Assets already referenced by a remotely loaded document must never be
  // re-downloaded just because the teacher drew another pencil stroke.
  const [initialTrustedAssetIds]=useState(()=>new Set((selfhostMode?initialAcknowledged?.items??[]:initial.data.items)
    .filter(item => item.kind === "image" || item.kind === "pdf")
    .map(item => item.assetId).filter((id): id is string => Boolean(id))));
  const trustedAssetIds=useRef(initialTrustedAssetIds);
  const rememberCommittedAssets=(data:DocumentData)=>{
    if(!selfhostMode)return;
    for(const item of data.items){
      if((item.kind==="image"||item.kind==="pdf")&&item.assetId)
        trustedAssetIds.current.add(item.assetId);
    }
  };
  // Only new/draft attachments block a write. Migrate old references
  // separately during a quiet interval, never on the first pen stroke.
  const saveFailure = useRef<{step:string;message:string;status?:number}|null>(null);
  const saveStep = useRef("ожидание");
  const boardUnavailableNoticeAt=useRef(-Infinity);
  const notifyBoardUnavailable=()=>{
    const now=Date.now();
    if(now-boardUnavailableNoticeAt.current<10000)return;
    boardUnavailableNoticeAt.current=now;
    setNotice(localBackupValid.current
      ?"Доска недоступна. Попросите владельца проверить доступ."
      :"Доска недоступна. Не закрывайте её, пока не сохраните копию изменений.",10000);
  };

  const lastBoardTouchAt = useRef(0);
  const lastBoardTouchTitle = useRef(title);
  const remoteVersion = useRef<number | null>(initialRemoteVersion);
  const remoteSaveInFlight = useRef(false);
  const remoteSaveInkMayRebase=useRef(false);
  // Only an authenticated exact foreign successor may invalidate an in-flight
  // CAS before its ACK. Keep the writer serialized until it actually settles.
  const remoteSaveSuperseded = useRef(false);
  const remoteSavePromise = useRef<Promise<void> | null>(null);
  const queuedRemoteSnapshot = useRef<DocumentData | null>(null);
  const remoteSaveFailures = useRef(0);
  const remoteRetryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const remoteDeniedRetryVersion=useRef<number|null>(null);
  const [initialFingerprint]=useState(()=>initialAcknowledged===null?null:documentFingerprint(initialAcknowledged));
  const acknowledgedDocument = useRef<string | null>(initialFingerprint);
  const acknowledgedSharedContent = useRef<string | null>(initialFingerprint);
  // Base for ALL unacknowledged local edits, including ink and ordinary
  // object transforms. Editor-specific bases alone cannot preserve them.
  const acknowledgedBoardData=useRef<DocumentData|null>(
    initialAcknowledged);
  const deferredRemote = useRef<RemoteBoardDocument | null>(null);
  const journalDeferred=useRef<{first:number;latest:number;started:number;reason:"save_in_flight"|"gesture"}|null>(null);
  const journalSettleRevision=()=>{
    const waiting=journalDeferred.current,version=remoteVersion.current;
    if(!selfhostMode||!waiting||version===null||version<waiting.latest)return;
    journalDeferred.current=null;
    selfhostJournalRevisionWaitSettled(boardSummary.id,waiting.first,version,
      Math.max(0,Math.round(performance.now()-waiting.started)),waiting.reason);
  };
  const journalLastInkSample=useRef(0);
  const pendingRemote = useRef<RemoteBoardDocument | null>(null);
  useEffect(()=>{
    if(rollbackEditor||!selfhostMode||demoMode||layoutEditing||!isBoardOwner||!initialAcknowledged)return;
    const assets=[...new Map(initialAcknowledged.items.filter(item=>(item.kind==="image"||item.kind==="pdf")&&item.assetId)
      .map(item=>[item.assetId!,item])).values()];
    if(!assets.length)return;
    let cancelled=false,cursor=0,lastInput=performance.now(),timer:ReturnType<typeof setTimeout>;
    const activity=()=>{lastInput=performance.now()};
    const schedule=(delay:number)=>{timer=setTimeout(run,delay)};
    const run=()=>{
      if(cancelled||cursor>=assets.length)return;
      if(document.hidden||remoteSaveInFlight.current||performance.now()-lastInput<3000){schedule(2000);return;}
      const item=assets[cursor++];
      void ensureBoardAssets(boardSummary.id,{...initialAcknowledged,items:[item]}).catch(()=>{})
        .finally(()=>{if(!cancelled&&cursor<assets.length)schedule(2000)});
    };
    document.addEventListener("pointerdown",activity,true);
    document.addEventListener("pointermove",activity,true);
    document.addEventListener("keydown",activity,true);
    schedule(15000);
    return()=>{cancelled=true;clearTimeout(timer);document.removeEventListener("pointerdown",activity,true);
      document.removeEventListener("pointermove",activity,true);document.removeEventListener("keydown",activity,true);};
  },[boardSummary.id,selfhostMode,demoMode,layoutEditing,isBoardOwner,initialAcknowledged,rollbackEditor]);
  const lastAttempt = useRef<{ version: number; fingerprint: string } | null>(null);
  const [, setRemoteConflict] = useState<RemoteBoardDocument | null>(null);
  const [, setConflictLocalBackup] = useState<DocumentData | null>(null);
  const [realtimeStatus, setRealtimeStatus] = useState<RealtimeStatus>("reconnecting");
  // Only ten continuous minutes in the background suspend board sockets.
  // A visible board stays connected even without pointer or keyboard activity.
  const [boardRealtimeAwake,setBoardRealtimeAwake]=useState(true);
  // Until the latest server revision is fetched, no interaction may edit a
  // document that another participant updated while this board was asleep.
  const [boardResumePending,setBoardResumePending]=useState(false);
  const boardResumePendingRef=useRef(false);
  const ocrSelected=selected.length===1&&items.filter(item=>item.id===selected[0]).length===1?items.find(item=>item.id===selected[0]&&item.kind==="image"&&item.assetId):undefined;
  const ocrDisplayed=ocrSelected?visibleOcrImageTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,ocrSelected.id):undefined;
  const ocrSourceKey=boardAiOpen&&!boardAiCollapsed&&boardAiMode==="assistant"&&canEdit&&!isStudent&&roleCapabilities.canUseTeacherTools&&!demoMode&&!rollbackEditor&&!layoutEditing&&!presentation&&!saveBlocked&&!boardResumePendingRef.current&&!objectEditorOpen&&!agentEditorEvidence.current.length&&!gesture.current&&!eraserSession.current&&ocrSelected&&ocrDisplayed&&JSON.stringify(ocrSelected)===JSON.stringify(ocrDisplayed)?
    JSON.stringify([aiScope,membershipWrite.current.epoch,view,boardViewportSize,ocrSelected]):"";
  if(ocrSourceKeyRef.current!==ocrSourceKey){ocrSourceKeyRef.current=ocrSourceKey;++ocrGeneration.current;}
  useLayoutEffect(()=>{clearBoardOcr();},[ocrSourceKey]);
  useEffect(()=>{
    const invalidate=()=>{assistantClipboard.current=null;clearBoardOcr();};window.addEventListener("lektrus:session-changed",invalidate);
    return()=>{assistantClipboard.current=null;if(ocrFenceTimer.current!==null)clearInterval(ocrFenceTimer.current);window.removeEventListener("lektrus:session-changed",invalidate);ocrAbort.current?.abort();if(ocrCropUrl.current)URL.revokeObjectURL(ocrCropUrl.current);if(ocrEnhancedUrl.current)URL.revokeObjectURL(ocrEnhancedUrl.current);};
  },[]);

  const boardResumeRequestRunning=useRef(false);
  const [boardResumeAttempt,setBoardResumeAttempt]=useState(0);
  const boardBackgroundSince=useRef<number|null>(document.hidden?Date.now():null);
  const boardIdleSleeping=useRef(false);

  const receiveRemote = useRef<(row: RemoteBoardDocument) => boolean|void>(() => {});
  const boardMounted = useRef(true);
  useEffect(() => {
    boardMounted.current = true;
    return () => {
      boardMounted.current = false;
      if (remoteRetryTimer.current!==null) {clearTimeout(remoteRetryTimer.current);remoteRetryTimer.current=null;}
      if (displayFrame.current != null) cancelAnimationFrame(displayFrame.current);
      if (gesturePaintFrame.current != null) cancelAnimationFrame(gesturePaintFrame.current);
      if (inkPaintFrame.current != null) cancelAnimationFrame(inkPaintFrame.current);
      if(inkCheckpointTimer.current!==null)clearTimeout(inkCheckpointTimer.current);
      if(remoteBackupTimer.current!==null)clearTimeout(remoteBackupTimer.current);
      displayFrame.current = null;
      gesturePaintFrame.current = null;
      pendingDisplayItems.current = null;
    };
  }, []);
  // Read recent server revisions once on entry, without blocking board rendering.
  useEffect(()=>{
    if(layoutEditing||!historyEnabled)return;
    let active=true;
    let previousVersion:number|null=null;
    try{
      const stored=localStorage.getItem(historyVisitKey);
      if(stored!==null){
        const value=Number(stored);
        if(Number.isSafeInteger(value)&&value>=0)previousVersion=value;
      }
    }catch{/* local history marker is optional */}
    void listBoardHistory(boardSummary.id,20).then(rows=>{
      if(!active)return;
      const recent=recentBoardHistory(rows,5);
      setRecentChanges(recent);
      setRecentNewCount(previousVersion===null?0:changesSinceLastVisit(rows,previousVersion,20).length);
      setRecentChangesOpen(false);
    }).catch(()=>{/* The full history remains available manually. */});
    return()=>{active=false};
  },[boardSummary.id,historyVisitKey,historyEnabled,layoutEditing,false]);

  // Mark server revisions seen when the user actually leaves this board.
  useEffect(()=>{

    const markSeen=()=>{
      const version=remoteVersion.current;
      if(version===null||!Number.isSafeInteger(version)||version<0)return;
      try{localStorage.setItem(historyVisitKey,String(version))}catch{/* ignore */}
    };
    window.addEventListener("pagehide",markSeen);
    return()=>{markSeen();window.removeEventListener("pagehide",markSeen)};
  },[historyVisitKey,false]);

  // Viewport is personal UI state, not shared board content. Persist it separately
  // so reopening or refreshing a board returns this user to the exact same place
  // without broadcasting pan/zoom changes as document revisions.
  useEffect(() => {
    viewRef.current = view;
    if (!realBoardUI) return;
    if (viewSaveTimer.current) clearTimeout(viewSaveTimer.current);
    viewSaveTimer.current = setTimeout(() => {
      viewSaveTimer.current = null;
      try {
        const serialized = JSON.stringify(viewRef.current);
        if (serialized !== lastViewSerialized.current) {
          localStorage.setItem(viewStorageKey, serialized);
          lastViewSerialized.current = serialized;
        }
      } catch {/* Board content saving still works if viewport persistence is unavailable. */}
    }, 350);
    return () => {
      if (viewSaveTimer.current) clearTimeout(viewSaveTimer.current);
    };
  }, [view, viewStorageKey,realBoardUI]);

  useEffect(() => {
    if (!realBoardUI) return;
    const saveViewNow = () => {
      try {
        const serialized = JSON.stringify(viewRef.current);
        if (serialized !== lastViewSerialized.current) {
          localStorage.setItem(viewStorageKey, serialized);
          lastViewSerialized.current = serialized;
        }
      } catch {/* Ignore storage failures during navigation. */}
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") saveViewNow();
    };
    window.addEventListener("pagehide", saveViewNow);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      saveViewNow();
      window.removeEventListener("pagehide", saveViewNow);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [viewStorageKey,realBoardUI]);
  useEffect(() => {
    if (!presentation || !presentationTimerRunning) return;
    const id = window.setInterval(() => {
      if (presentationTimerMode === "elapsed") {
        setPresentationElapsed((value) => value + 1);
      } else {
        setPresentationCountdownRemaining((value) => {
          if (value <= 1) {
            setPresentationTimerRunning(false);
            setNotice("Время вышло");
            return 0;
          }
          return value - 1;
        });
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [presentation, presentationTimerRunning, presentationTimerMode]);

  const pushRemoteSnapshot = useCallback(async (data: DocumentData, knownFingerprint?: string) => {
    if (!membershipCanSend() || rollbackWriteBlocked.current || layoutEditing || !documentSyncEnabled || !canEdit || !boardMounted.current || pendingRemote.current || boardIdleSleeping.current || boardResumePendingRef.current) return;
    // Every save entry point (pointer, autosave, rebase, visibility) shares
    // the same retry gate. Local snapshots and live motion keep advancing.
    // The timer retries snapshot.current, not a stale captured document.
    if(remoteRetryTimer.current!==null)return;
    // An inverse edit can equal the OLD acknowledged version while a
    // stroke checkpoint is in flight. Queue it before the equality check.
    if (remoteSaveInFlight.current) {
      queuedRemoteSnapshot.current = data;
      const stream=inkPipeline.current;
      if(stream&&stream.gesture===lastInkGesture.current&&stream.offer(data))
        queuedRemoteSnapshot.current=null;
      return;
    }
    // A peer revision deferred by a gesture must be applied before a queued
    // local write uses its expected version. Never race the pointer-up timer.
    const pendingRevision=deferredRemote.current;
    if(pendingRevision&&pendingRevision.version>(remoteVersion.current??-1)){
      deferredRemote.current=null;
      receiveRemote.current(pendingRevision);
      if(pendingRevision.version>(remoteVersion.current??-1)){
        queuedRemoteSnapshot.current=snapshot.current??data;
        return;
      }
      data=snapshot.current??data;
      knownFingerprint=undefined;
    }
    let fingerprint = knownFingerprint ?? documentFingerprint(data);
    if (fingerprint === acknowledgedDocument.current ||
        fingerprint === acknowledgedSharedContent.current) return;
    remoteSaveInFlight.current = true;
    remoteSaveSuperseded.current = false;
    const inkGesture=lastInkGesture.current;
    remoteSaveInkMayRebase.current=selfhostMode&&!rollbackEditor&&!!inkGesture;
    let rebasedVersion=-1;
    const acceptRebased=(accepted:DocumentData,version:number,coveredRoots?:readonly string[])=>{
      if(!boardMounted.current)return;
      if(inkGesture?.startsWith("erase:")&&coveredRoots?.length){
        // No local write occurred on these roots: another participant had
        // already removed the same intervals. Exclude only those roots from
        // the gesture's personal Undo even if the whole source disappeared.
        const roots=coveredEraseRoots.current.get(inkGesture)??new Set<string>();
        for(const root of coveredRoots)roots.add(root);
        coveredEraseRoots.current.delete(inkGesture);
        coveredEraseRoots.current.set(inkGesture,roots);
        while(coveredEraseRoots.current.size>80)coveredEraseRoots.current.delete(coveredEraseRoots.current.keys().next().value!);
        for(const edit of personalHistory.current.entries)if(edit.inkGesture===inkGesture)edit.coveredInkRoots=[...roots];
      }
      if(version<=rebasedVersion)return;
      rebasedVersion=version;
      // This is a confirmed LOCAL operation, not a complete server snapshot.
      // Its accepted contents must be the baseline when reconciling, so a
      // peer deletion after the commit cannot be mistaken for our new insert.
      const hash=documentFingerprint(accepted);
      acknowledgedBoardData.current=accepted;
      acknowledgedDocument.current=hash;
      acknowledgedSharedContent.current=hash;
    };
    const startedAt=Date.now();
    const inkCursor=lastInkCursor.current?.gesture===inkGesture?lastInkCursor.current?.cursor:undefined;
    let retryAfterFailure=false,streamedInk=false;
    try {
      // Verify/upload ONLY newly introduced attachments. Existing references
      // are already part of the previously persisted board, and checking them
      // via Storage GET used to download each full PDF/image before every save.
      const unsyncedAssets = data.items.filter(item =>
        (item.kind === "image" || item.kind === "pdf") &&
        item.assetId && !trustedAssetIds.current.has(item.assetId));
      if (unsyncedAssets.length) {
        if(rollbackEditor)throw Error("rollback_assets_not_supported");
        saveStep.current = "проверка новых вложений";
        await ensureBoardAssets(boardSummary.id,{...data,items:unsyncedAssets});
        for(const item of unsyncedAssets)if(item.assetId)trustedAssetIds.current.add(item.assetId);
      }
      if (!membershipCanSend() || !boardMounted.current || remoteSaveSuperseded.current) return;
      saveStep.current = selfhostMode ? "ответ собственного сервера" : "ответ Supabase";
      const expectedVersion = remoteVersion.current ?? 0;
      // Do not block the real board save with canvas rendering or loading media.
      // Use the last prepared preview; refresh it separately after acknowledgement.
      const previousPreview = cachedBoardPreview(boardSummary.id);
      lastAttempt.current = { version: expectedVersion + 1, fingerprint };
      const payload = {...data, preview: previousPreview??""};
      let result:{conflict:boolean;version:number;document?:unknown;updated_at?:string};
      if(selfhostMode){
        try{
          const adminLegacyHttpWrite=adminMaintenance&&isAppAdmin&&rolePreview==="actual";
          // Keep the normal serial save/recovery path for older servers and
          // ordinary edits. Ink-only changes can fill a small versioned window.
          const acknowledge=(accepted:DocumentData,version:number)=>{
            if(!boardMounted.current||remoteSaveSuperseded.current||version<(remoteVersion.current??-1))return;
            data=accepted;fingerprint=documentFingerprint(accepted);
            remoteVersion.current=version;
            acknowledgedDocument.current=fingerprint;
            acknowledgedSharedContent.current=fingerprint;
            acknowledgedBoardData.current=accepted;
            confirmAttachmentDecisions(accepted);
            if(membershipCanSend()&&!adminHidden)committedInkHint.current?.(version);
            lastAttempt.current={version,fingerprint};
            const waiting=queuedRemoteSnapshot.current;
            if(membershipCanSend()&&waiting&&inkPipeline.current?.offer(waiting))queuedRemoteSnapshot.current=null;
          };
          const initial=data;
          const stream=inkGesture&&!rollbackEditor&&!adminLegacyHttpWrite?selfhostStartInkPipeline(
            boardSummary.id,expectedVersion,payload as unknown as Record<string,unknown>,inkGesture,inkCursor,
            version=>acknowledge(initial,version),
            isStudent&&!isBoardOwner?acknowledgedBoardData.current as unknown as Record<string,unknown>??undefined:undefined,
            (accepted,version,coveredRoots)=>acceptRebased(accepted as unknown as DocumentData,version,coveredRoots),membershipCanSend):null;
          streamedInk=!!stream;
          if(stream&&inkGesture){
            inkPipeline.current={gesture:inkGesture,offer:next=>{
              if(!membershipCanSend()||!boardMounted.current||remoteSaveSuperseded.current||lastInkGesture.current!==inkGesture||pendingRemote.current||
                (deferredRemote.current&&deferredRemote.current.version>(remoteVersion.current??-1)&&
                  deferredRemote.current.updated_by!==authUser.id))return false;
              const cursor=next===snapshot.current&&lastInkCursor.current?.gesture===inkGesture?lastInkCursor.current.cursor:undefined;
              return stream.offer({...next,preview:previousPreview??""} as unknown as Record<string,unknown>,cursor,
                version=>acknowledge(next,version));
            }};
          }
          const saved=rollbackEditor?await rollbackEditor.save(expectedVersion,payload):stream?await stream.done:await selfhostSaveDocument(
            boardSummary.id,expectedVersion,payload as unknown as Record<string,unknown>,inkGesture??undefined,inkCursor,
            isStudent&&!isBoardOwner?acknowledgedBoardData.current as unknown as Record<string,unknown>??undefined:undefined,membershipCanSend,adminLegacyHttpWrite
          );
          result={conflict:false,version:saved.version};
        }catch(error){
          if(rollbackEditor){
            if(!(error instanceof RollbackVersionConflict))throw error;
            // Strict CAS failed before any write. Only reconcile a newer
            // confirmed revision through the mounted rollback transport;
            // never retry an old payload or obtain a replacement grant.
            if(remoteSaveSuperseded.current&&
               (remoteVersion.current??-1)>=error.currentVersion)return;
            const held=deferredRemote.current;
            if(held?.document&&held.version>=error.currentVersion&&held.version>(remoteVersion.current??-1))return;
            const latest=await rollbackEditor.read();
            if(!boardMounted.current)return;
            if(latest.version<error.currentVersion)throw error;
            if(latest.version<=(remoteVersion.current??-1)){
              if(remoteSaveSuperseded.current)return;
              throw error;
            }
            if(!deferredRemote.current||deferredRemote.current.version<latest.version)
              deferredRemote.current={board_id:latest.board_id,version:latest.version,document:latest.document,
                updated_at:latest.updated_at??"",updated_by:latest.updated_by};
            // finally applies the peer revision via the existing three-way
            // merge; only its fresh merged draft is eligible for a new CAS.
            return;
          }
          if(error instanceof SelfhostHttpError&&error.status===409&&error.code!=="plan_limit"){
            if(error.code==="ink_rebased"){
              // Non-pipelined socket writes have one accepted candidate.
              if(rebasedVersion<0&&error.committedVersion!==undefined)acceptRebased(data,error.committedVersion,error.coveredRoots);
              if(!membershipCanSend())return;
              const held=deferredRemote.current;
              if(held?.document&&held.version>=rebasedVersion)return;
              const reconciled=await selfhostReadReconcileDocument(boardSummary.id,Math.max(rebasedVersion,remoteVersion.current??expectedVersion));
              if(!boardMounted.current)return;
              if(!reconciled.document||reconciled.version<rebasedVersion)
                throw new Error("Сервер ещё не вернул подтверждённую ревизию.");
              if(reconciled.version>(remoteVersion.current??expectedVersion)&&
                 (!deferredRemote.current||deferredRemote.current.version<reconciled.version)){
                deferredRemote.current={board_id:reconciled.board_id,version:reconciled.version,document:reconciled.document,
                  updated_at:reconciled.updated_at??"",updated_by:reconciled.updated_by};
              }
              return;
            }
            if(!membershipCanSend())return;
            if(remoteSaveSuperseded.current){
              // Already rebased the foreign successor on receipt. Another
              // read would hold newer local work behind an obsolete write.
              selfhostLogBoardSync(boardSummary.id,{event:"save_error",status:409,expected_version:expectedVersion,
                version:remoteVersion.current??expectedVersion,conflict_source:error.code==="peer_revision_pending"?"known_peer_revision":"other_conflict",elapsed_ms:Date.now()-startedAt});
              return;
            }
            // A version-checked socket patch may already contain the peer
            // revision that rejected our write. Rebase it immediately in
            // finally; do not extend save_in_flight by another HTTP round trip.
            const held=deferredRemote.current;
            if(held?.document&&held.version>(remoteVersion.current??expectedVersion)){
              selfhostLogBoardSync(boardSummary.id,{event:"save_error",status:409,expected_version:expectedVersion,
                version:held.version,conflict_source:error.code==="peer_revision_pending"?"known_peer_revision":"other_conflict",elapsed_ms:Date.now()-startedAt});
              return;
            }
            const latest=await selfhostReadReconcileDocument(boardSummary.id,(remoteVersion.current??expectedVersion)+1);
            if(!boardMounted.current)return;
            if(latest.document&&latest.version>(remoteVersion.current??expectedVersion)){
              selfhostLogBoardSync(boardSummary.id,{event:"save_error",status:409,expected_version:expectedVersion,
                version:latest.version,conflict_source:error.code==="peer_revision_pending"?"known_peer_revision":"other_conflict",elapsed_ms:Date.now()-startedAt});
              if(deferredRemote.current&&deferredRemote.current.version>=latest.version)return;
              deferredRemote.current={
                board_id:latest.board_id,version:latest.version,
                document:latest.document,updated_at:latest.updated_at??"",
                updated_by:latest.updated_by,
              };
              return;
            }
          }
          throw error;
        }
      }else{
        result=await (adminMaintenance ? adminSaveRemoteBoardDocument : saveRemoteBoardDocument)(
          boardSummary.id,payload,expectedVersion
        );
      }
      if (!boardMounted.current || remoteSaveSuperseded.current || result.version<(remoteVersion.current??-1)) return;
      if (result.conflict) {
        const row = { board_id: boardSummary.id, version: result.version, document: result.document, updated_at: result.updated_at ?? "" };
        if (!deferredRemote.current || row.version > deferredRemote.current.version) deferredRemote.current = row;
        return;
      }
      remoteVersion.current = result.version;
      acknowledgedDocument.current = fingerprint;
      // The shared fingerprint is identical: the personal viewport is omitted.
      // Reusing this hash avoids a second full document traversal per save.
      acknowledgedSharedContent.current = fingerprint;
      acknowledgedBoardData.current = data;
      confirmAttachmentDecisions(data);
      // Record the result of requests sent before cutoff, but do not write
      // the dirty local copy or start any new work from this old closure.
      if(!membershipCanSend())return;
      if(inkGesture&&!adminHidden)committedInkHint.current?.(result.version);
      // A newer local edit may already be queued. Never clear its pending flag
      // merely because the previous remote revision finished.
      const latestLocal=snapshot.current;
      const latestIsCommitted=!!latestLocal&&documentFingerprint(latestLocal)===fingerprint;
      if(selfhostMode&&latestLocal&&gesture.current?.mode!=="draw"&&!eraserSession.current){
        // Update the local document and base together, including on the
        // quiet edge of a pipeline. Never advance a standalone pending-base
        // beyond the cached document. A quota failure retains the old record.
        try{
          const serialized=measureBoardWork("draft_serialize",()=>latestIsCommitted?localDraftSerializer.document(latestLocal):
            localDraftSerializer.draft(latestLocal,data,result.version));
          if(serialized!==lastLocalSerialized.current){
            writeLocalWorkingCopy(serialized);
            lastLocalSerialized.current=serialized;
          }
        }catch{localBackupValid.current=false;}
      }
      if(latestIsCommitted){
        // No older projected revision may resurrect a fragment whose
        // removal is confirmed by the server.
        setCommittedProjection(current=>current&&current.version<=result.version?null:current);
        if(!eraserSession.current&&!deferredRemote.current)localInkDeletes.current.clear();
        if(!selfhostMode)try{localStorage.removeItem(storageKey+".pending-sync");localStorage.removeItem(storageKey+".pending-base")}catch{}
        pendingEditorBases.current.clear();
      }else if(!selfhostMode&&gesture.current?.mode!=="draw"&&!eraserSession.current){
        try{
          localStorage.setItem(storageKey+".pending-base",JSON.stringify(data));
        }catch{try{localStorage.removeItem(storageKey+".pending-base")}catch{}}
      }
      remoteSaveFailures.current = 0;
      remoteDeniedRetryVersion.current=null;
      saveFailure.current = null;
      saveStep.current = "сохранено";
      if (remoteRetryTimer.current) {
        clearTimeout(remoteRetryTimer.current);
        remoteRetryTimer.current = null;
      }
      setSaveStatus(latestIsCommitted?"Сохранено на сервере":"Синхронизация локальных изменений…");
      if(selfhostMode){
        const now=Date.now();
        if(!inkGesture||now-journalLastInkSample.current>=5000){
          if(inkGesture)journalLastInkSample.current=now;
          selfhostLogBoardSync(boardSummary.id,{event:inkGesture?(streamedInk?"ink_pipeline_sample":"ink_save_sample"):"save_ack",version:result.version,elapsed_ms:now-startedAt,count:data.items.length+(data.ink?.length??0),ink:!!inkGesture});
        }
        journalSettleRevision();
      }
      // The thumbnail is decorative metadata, not an autosave prerequisite.
      // It can finish even if the editor unmounts when returning to the dashboard.
      if(!selfhostMode)scheduleBackgroundBoardPreview(boardSummary.id,data,result.version);
    } catch (error) {
      retryAfterFailure=true;
      if(!membershipCanSend())return;
      if(rollbackEditor){
        // No automatic retry of an ambiguous or non-CAS recovery failure.
        // Preserve the scoped draft; a new explicit admission is required.
        rollbackWriteBlocked.current=true;
        const latest=snapshot.current;
        if(latest)try{writeLocalWorkingCopy(localDraftSerializer.draft(latest,acknowledgedBoardData.current,remoteVersion.current));}catch{}
        setRollbackDenied(true);
        setSaveStatus("Редактирование временно недоступно");
        setNotice("Редактирование приостановлено. Не закрывайте доску, пока не сохраните черновик из меню.");
        return;
      }
      if(selfhostMode)selfhostLogBoardSync(boardSummary.id,{event:"save_error",version:remoteVersion.current??0,status:error instanceof SelfhostHttpError?error.status:0,elapsed_ms:Date.now()-startedAt});
      const message=error instanceof Error?error.message:String(error);
      // A stale local draft can contain a foreign/deleted ID that the server
      // correctly rejects as a new insertion. Quarantine only invalid
      // inserts, never assign their authorship to the current participant.
      if(selfhostMode&&isStudent&&!isBoardOwner&&error instanceof SelfhostHttpError&&error.status===403&&
         acknowledgedBoardData.current&&snapshot.current){
        const latest=snapshot.current;
        const partition=partitionStudentDraftInserts(expandDocumentInk(acknowledgedBoardData.current),expandDocumentInk(latest),authUser.id);
        if(partition.rejected.length&&preserveRejectedStudentInserts(storageKey,authUser.id,partition.rejected)){
          const rejectedIds=new Set(partition.rejected.map(item=>item.id));
          const repaired=packDocumentInk({...latest,items:partition.items,ink:undefined});
          display(itemsRef.current.filter(item=>!rejectedIds.has(item.id)),true);
          snapshot.current=repaired;
          queuedRemoteSnapshot.current=null;
          setNotice("Часть изменений не удалось сохранить на доске. Они сохранены отдельно в этом браузере.");
          setSaveStatus("Локальная копия · повторная синхронизация…");
          window.setTimeout(()=>{if(boardMounted.current)flushSave()},0);
          return;
        }
      }
      saveFailure.current={step:saveStep.current,message:message.slice(0,260),status:error instanceof SelfhostHttpError?error.status:0};
      // A 404 from the actual board document write (not from the earlier
      // attachment check) means this board is unavailable. A 403 can also
      // be an object-policy denial; never mislabel that as revoked access.
      if(selfhostMode&&saveStep.current==="ответ собственного сервера"&&error instanceof SelfhostHttpError&&error.status===404)
        notifyBoardUnavailable();

      if(error instanceof SelfhostHttpError&&error.code==="plan_limit"){
        setSaveStatus("Лимит тарифа · изменения сохранены локально");
        return;
      }
      // A short Supabase/network hiccup must not permanently leave the board in
      // a scary "server unavailable" state. The local copy is already safe,
      // so retry the latest snapshot quietly with a small exponential backoff.
      remoteSaveFailures.current += 1;
      // Permission/validation failures do not heal at network retry speed.
      // Retain local work, but avoid repeatedly hammering the same rejected
      // snapshot while waiting for a real document/permission change.
      const denied=error instanceof SelfhostHttpError&&[403,413,422].includes(error.status);
      const delay = remoteSaveRetryDelay(remoteSaveFailures.current,denied);
      remoteDeniedRetryVersion.current=denied?(remoteVersion.current??-1):null;
      setSaveStatus(error instanceof SelfhostHttpError&&[403,413,422].includes(error.status)
        ? (localBackupValid.current?"Изменения сохранены в браузере, но не на общей доске":"Не удалось сохранить изменения")
        : remoteSaveFailures.current < 3
          ? localBackupValid.current?"Сохранено локально · повторная синхронизация…":"Не сохранено · повторная синхронизация…"
          : localBackupValid.current?"Сохранено локально · восстанавливаем связь с сервером…":"Не сохранено · восстанавливаем связь с сервером…");
      if (remoteRetryTimer.current) clearTimeout(remoteRetryTimer.current);
      if(boardIdleSleeping.current)return;
      remoteRetryTimer.current = setTimeout(() => {
        remoteRetryTimer.current = null;
        remoteDeniedRetryVersion.current=null;
        if (!membershipCanSend() || !boardMounted.current || !snapshot.current || pendingRemote.current) return;
        void pushRemoteSnapshot(snapshot.current);
      }, delay);
    } finally {
      inkPipeline.current=null;
      remoteSaveInFlight.current = false;
      remoteSaveInkMayRebase.current=false;
      remoteSaveSuperseded.current = false;
      if(!membershipCanSend()){queuedRemoteSnapshot.current=null;return;}
      const deferred = deferredRemote.current;
      deferredRemote.current = null;
      const needsRebase=!!deferred&&deferred.version>(remoteVersion.current??-1);
      const queued = queuedRemoteSnapshot.current;
      queuedRemoteSnapshot.current = null;
      if (boardMounted.current && deferred) {
        receiveRemote.current(deferred);
        if(needsRebase&&deferred.version>(remoteVersion.current??-1)&&queued)
          queuedRemoteSnapshot.current=snapshot.current??queued;
      }
      // A competing server revision must be rebased BEFORE starting another
      // save. Sending a previously queued, unrebased document overwrites ink.
      // An own/stale notification can be deferred during a save too. It is
      // ignored by receiveRemote, so it must not swallow the next queued edit.
      if (queued && !retryAfterFailure && boardMounted.current) {
        if(!needsRebase)void pushRemoteSnapshot(snapshot.current??queued);
        else if(deferred&&(remoteVersion.current??-1)>=deferred.version){
          // A successful own-ACK/unchanged-content revision may return without
          // scheduling the conflict-path flush. Preserve the newest model,
          // never replay the captured pre-rebase document.
          if(saveTimer.current===null)saveTimer.current=setTimeout(()=>{if(boardMounted.current)flushSave()},0);
        }
      }
    }
  }, [boardSummary.id, authUser.id, canEdit, layoutEditing, documentSyncEnabled, selfhostMode, adminMaintenance,isAppAdmin,rolePreview,isStudent,isBoardOwner,rollbackEditor,membershipRenderEpoch]);

  const flushSave = useCallback(() => {
    if (!membershipCanSend() || !canEdit || layoutEditing || demoMode) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    labCheckpointStartedAt.current = null;
    if (!snapshot.current) return;
    try {
      const data = snapshot.current;
      // Serialize once per flush. Large boards used to be stringified repeatedly for
      // local save, fingerprint checks and metadata touches, which caused visible stalls.
      const fingerprint = documentFingerprint(data);
      const pendingSelfhost=selfhostMode&&documentSyncEnabled&&
        (remoteSaveInFlight.current||fingerprint!==acknowledgedDocument.current&&fingerprint!==acknowledgedSharedContent.current);
      const serialized = measureBoardWork("draft_serialize",()=>selfhostMode?
        pendingSelfhost?localDraftSerializer.draft(data,acknowledgedBoardData.current,remoteVersion.current):localDraftSerializer.document(data)
        :JSON.stringify(data));
      if (serialized !== lastLocalSerialized.current) {
        try {
          writeLocalWorkingCopy(serialized);
          lastLocalSerialized.current=serialized;
          if(documentSyncEnabled&&!selfhostMode){
            try{
              localStorage.setItem(storageKey+".pending-sync","1");
              if(acknowledgedBoardData.current)
                localStorage.setItem(storageKey+".pending-base",JSON.stringify(acknowledgedBoardData.current));
              else localStorage.removeItem(storageKey+".pending-base");
            }catch{try{localStorage.removeItem(storageKey+".pending-base")}catch{}}
          }
        } catch(error) {
          // localStorage is often limited to 5 MB. A full quota must NEVER
          // prevent a remote save. Keep the explicit backup warning for exit.
          localBackupValid.current=false;
          saveFailure.current={step:"локальная копия",message:error instanceof Error?error.message:String(error)};
        }
      }
      if (!boardMounted.current) return;
      if (documentSyncEnabled && (pendingRemote.current || boardIdleSleeping.current || boardResumePendingRef.current)) return;
      if(documentSyncEnabled && !remoteSaveInFlight.current && (
        fingerprint === acknowledgedDocument.current ||
        fingerprint === acknowledgedSharedContent.current
      )){
        if(!selfhostMode)try{localStorage.removeItem(storageKey+".pending-sync");localStorage.removeItem(storageKey+".pending-base")}catch{}
        setSaveStatus("Сохранено на сервере");
        return;
      }

      // Board-list metadata does not need a PATCH on every board edit. Throttling this
      // removes a second request (and for collaborators sometimes a role lookup) from
      // the hot autosave path while still keeping recent boards ordered correctly.
      const now = Date.now();
      const titleChanged = lastBoardTouchTitle.current !== data.title;
      if (!demoMode && !selfhostMode && (titleChanged || now - lastBoardTouchAt.current >= 15_000)) {
        lastBoardTouchAt.current = now;
        lastBoardTouchTitle.current = data.title;
        void touchBoard(authUser.id, boardSummary.id, data.title, boardSummary.role).then((updatedBoard) => {
          if (updatedBoard && boardMounted.current) onBoardChanged(updatedBoard);
        }).catch(() => {});
      }
      if (documentSyncEnabled) {
        saveStep.current="подготовка";
        setSaveStatus("Сохранение на сервер…");
        const pending=pushRemoteSnapshot(data,fingerprint);
        remoteSavePromise.current=pending;
        void pending.finally(()=>{
          if(remoteSavePromise.current===pending)remoteSavePromise.current=null;
        });
      } else {
        setSaveStatus(localBackupValid.current?"Сохранено в браузере":"Недостаточно места для локальной копии");
        if(localBackupValid.current)scheduleBackgroundBoardPreview(boardSummary.id,data,null);
      }
    } catch(error) {
      saveFailure.current={step:"подготовка документа",message:error instanceof Error?error.message:String(error)};
      setSaveStatus("Не удалось подготовить документ к сохранению");
    }
  }, [authUser.id, boardSummary.id, onBoardChanged, storageKey, canEdit, layoutEditing, pushRemoteSnapshot, documentSyncEnabled, selfhostMode, demoMode,membershipRenderEpoch]);

  // A real return of connectivity can release a stalled network save once.
  // Never release permission/size/validation backoff, and always retry the
  // latest local model through the normal authoritative rebase gate.
  useEffect(()=>{
    if(!selfhostMode||!documentSyncEnabled||!canEdit||layoutEditing||demoMode)return;
    let wasOffline=navigator.onLine===false;
    const offline=()=>{if(navigator.onLine===false)wasOffline=true};
    const online=()=>{
      if(navigator.onLine===false||!wasOffline)return;
      wasOffline=false;
      if(remoteRetryTimer.current===null||remoteDeniedRetryVersion.current!==null||
        !boardMounted.current||boardIdleSleeping.current||boardResumePendingRef.current||pendingRemote.current)return;
      clearTimeout(remoteRetryTimer.current);remoteRetryTimer.current=null;
      flushSave();
    };
    window.addEventListener("offline",offline);
    window.addEventListener("online",online);
    return()=>{window.removeEventListener("offline",offline);window.removeEventListener("online",online)};
  },[selfhostMode,documentSyncEnabled,canEdit,layoutEditing,demoMode,flushSave]);

  // Ink and erasing have their own durable checkpoints during the gesture.
  // This effect handles completed object edits and in-progress text.
  useEffect(() => {
    if ((saveBlocked) || membershipWrite.current.reconciling || gesture.current || eraserSession.current) return;
    const data: DocumentData = packDocumentInk({
      version: 1,
      title,
      view: viewRef.current,
      background:boardBackground,
      backgroundShared:backgroundIsShared,
      subject:lectrisBoardOrganization.subject,
      items: editing
        ? itemsRef.current.map((i) => (i.id === editing ? { ...i, text: draftRef.current } : i))
        : itemsRef.current,
    });
    snapshot.current = data;
    const remoteOnly=cleanRemoteSnapshot.current;
    cleanRemoteSnapshot.current=null;
    if(remoteOnly&&!editing&&data.items===remoteOnly.items&&
      documentFingerprint(data)===acknowledgedSharedContent.current)return;
    if (!canEdit||demoMode) return;
    // Do not hash/stringify the entire board on every keystroke or React update.
    // The debounced flush performs both operations once after editing settles.
    setSaveStatus("Сохранение…");
    if (saveTimer.current) clearTimeout(saveTimer.current);
    const automatic = labSimulationOnly.current && !editing;
    if (!automatic) labCheckpointStartedAt.current = null;
    const now = Date.now();
    if (automatic && labCheckpointStartedAt.current===null)
      labCheckpointStartedAt.current=now;
    saveTimer.current = setTimeout(flushSave,automatic?
      labSimulationCheckpointDelayMs(now,labCheckpointStartedAt.current!):editing?150:75);
  }, [
    items,
    title,
    boardBackground,
    backgroundIsShared,
    lectrisBoardOrganization.subject,
    editing,
    draft,
    saveBlocked,
    flushSave,
  ]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") flushSave();
    };
    window.addEventListener("pagehide", flushSave);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      flushSave();
      window.removeEventListener("pagehide", flushSave);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [flushSave]);
  // Visibility drives the lease. Returning before the deadline keeps the
  // same connection and never consumes an input.
  useEffect(()=>{
    if(demoMode||layoutEditing)return;
    let timeout:ReturnType<typeof setTimeout>|undefined;
    const suspend=()=>{
      if(boardIdleSleeping.current)return;
      boardIdleSleeping.current=true;
      if(remoteRetryTimer.current){clearTimeout(remoteRetryTimer.current);remoteRetryTimer.current=null;}
      boardResumePendingRef.current=false;
      setBoardResumePending(false);
      flushSave();
      setRealtimeStatus("offline");
      setBoardRealtimeAwake(false);
    };
    const arm=()=>{
      if(!boardRealtimeAwake||timeout!==undefined||boardBackgroundSince.current===null)return;
      const due=boardIdleRemaining(boardBackgroundSince.current);
      timeout=setTimeout(()=>{
        timeout=undefined;
        if(boardBackgroundSince.current===null||!document.hidden)return;
        if(!boardIdleExpired(boardBackgroundSince.current)){arm();return;}
        suspend();
      },due);
    };
    const visibility=()=>{
      if(document.hidden){
        if(boardBackgroundSince.current===null){
          boardBackgroundSince.current=Date.now();
          if(selfhostMode)selfhostSetBoardBackground(boardSummary.id,boardBackgroundSince.current);
        }
        arm();
        return;
      }
      clearTimeout(timeout);timeout=undefined;
      const wasHidden=boardBackgroundSince.current!==null;
      const expired=boardIdleExpired(boardBackgroundSince.current);
      boardBackgroundSince.current=null;
      const mustResume=expired||boardIdleSleeping.current||!boardRealtimeAwake;
      boardIdleSleeping.current=false;
      if(mustResume){
        boardResumePendingRef.current=true;
        setBoardResumePending(true);
        setBoardRealtimeAwake(true);
      }
      if(selfhostMode&&(wasHidden||mustResume))selfhostSetBoardBackground(boardSummary.id,null);
    };
    const userAction=(event:Event)=>{
      if(!event.isTrusted||!boardResumePendingRef.current)return;
      if(event.type==="pointermove"&&(!(event instanceof PointerEvent)||(!event.buttons&&event.pointerType!=="touch")))return;
      if(!boardResumeRequestRunning.current)setBoardResumeAttempt(value=>value+1);
      if(event.cancelable)event.preventDefault();
      event.stopImmediatePropagation();
    };
    const events=["pointerdown","pointerup","pointermove","click","keydown","beforeinput","wheel","input"] as const;
    for(const type of events)
      document.addEventListener(type,userAction,{capture:true,passive:false});
    document.addEventListener("visibilitychange",visibility);
    window.addEventListener("focus",visibility);window.addEventListener("pageshow",visibility);
    visibility();
    return()=>{
      clearTimeout(timeout);
      for(const type of events)document.removeEventListener(type,userAction,true);
      document.removeEventListener("visibilitychange",visibility);
      window.removeEventListener("focus",visibility);window.removeEventListener("pageshow",visibility);
    };
  },[boardRealtimeAwake,boardSummary.id,demoMode,layoutEditing,flushSave,selfhostMode]);
  const exportSyncJournal=async()=>{
    if(!showAdminControls||!((selfhostMode&&!demoMode))||layoutEditing)return;
    try{
      const journal=await selfhostExportBoardSync(boardSummary.id);
      const report=(journal);
      const saved=await saveExport(new Blob([JSON.stringify(report,null,2)],{type:"application/json"}),"lektrus-sync-"+boardSummary.id+"-"+new Date().toISOString().slice(0,10)+".json");
      if(saved)setNotice("Журнал синхронизации выгружен");
    }catch{setNotice("Не удалось выгрузить журнал синхронизации");}
  };
  const refreshDiscussions=useCallback(async()=>{setDiscussionRows(await listBoardComments(boardSummary.id))},[boardSummary.id]);
  const refreshDiscussionParticipants=useCallback(async()=>{setDiscussionParticipants(await listBoardCommentParticipants(boardSummary.id))},[boardSummary.id]);
  const openDiscussions=async(focusId:string|null=null)=>{
    if(!discussionEnabled){setNotice("Обсуждения доступны при подключённом сервере");return}
    setChatOpen(true);setChatUnread(0);setDiscussionOpen(true);setDiscussionBusy(true);setDiscussionError("");if(focusId)setDiscussionFocusId(focusId);
    try{await Promise.all([refreshDiscussions(),refreshDiscussionParticipants()])}catch(error){setDiscussionError(error instanceof Error?error.message:"Не удалось загрузить обсуждения")}finally{setDiscussionBusy(false)}
  };
  const chatOpenRef=useRef(chatOpen);
  chatOpenRef.current=chatOpen;
  useEffect(()=>{
    if(layoutEditing||!discussionEnabled||!boardRealtimeAwake)return;
    const refresh=()=>{void refreshDiscussions().catch(()=>{})};

    return subscribeBoardComments(boardSummary.id,()=>{
      if(!chatOpenRef.current)setChatUnread(value=>Math.min(99,value+1));
      refresh();
    },refresh);
  },[boardSummary.id,authUser.id,discussionEnabled,layoutEditing,refreshDiscussions,boardRealtimeAwake,false]);
  useEffect(()=>{
    const requested=new URLSearchParams(window.location.search).get("discussion");
    if(requested){setDiscussionFocusId(requested);void openDiscussions(requested)}
  // Opening a notification deep-link is intentionally a one-time action for this mounted board.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  },[boardSummary.id]);
  useEffect(()=>{
    if(!discussionOpen||!discussionFocusId||!discussionRows.length)return;
    const requested=discussionRows.find(x=>x.id===discussionFocusId);
    const rootId=requested?.parent_id||requested?.id||discussionFocusId;
    window.setTimeout(()=>document.getElementById(`discussion-${rootId}`)?.scrollIntoView({behavior:"smooth",block:"center"}),60);
  },[discussionOpen,discussionFocusId,discussionRows]);
  const insertDiscussionMention=(person:BoardCommentParticipant)=>{
    const mention=`@${person.display_name}`;
    setDiscussionDraft(value=>`${value}${value&&!/\s$/.test(value)?" ":""}${mention} `);
  };
  const sendDiscussion=async()=>{
    const body=discussionDraft.trim();if(!body)return;
    setDiscussionBusy(true);setDiscussionError("");
    try{const created=await createBoardComment(boardSummary.id,body,discussionReplyTo);setDiscussionDraft("");setDiscussionReplyTo(null);if(created?.id)setDiscussionFocusId(created.id);await refreshDiscussions()}
    catch(error){setDiscussionError(error instanceof Error?error.message:"Не удалось отправить комментарий")}
    finally{setDiscussionBusy(false)}
  };
  const toggleDiscussionResolved=async(row:BoardCommentThread)=>{
    if(!canEdit)return;setDiscussionBusy(true);setDiscussionError("");
    try{await setBoardCommentResolved(row.id,!row.resolved);await refreshDiscussions()}
    catch(error){setDiscussionError(error instanceof Error?error.message:"Не удалось изменить статус")}
    finally{setDiscussionBusy(false)}
  };

  const saveBeforeLeaving=async (logout=false)=>{
    if(leavingBoard)return;
    if(membershipWrite.current.raw!==null&&!membershipWrite.current.archived){
      setNotice(permissionDraftExitNotice,10000);
      return;
    }

    if(demoMode){onBackToBoards();return;}
    setLeavingBoard(true);
    try{
      finishEdit();
      // Read the synchronous object model, not the last scheduled React frame.
      const latest=currentDocument();
      snapshot.current=latest;
      flushSave();
      // A peer may commit while the exit dialog is waiting. The accepted
      // merged snapshot can have a different hash than the original local
      // candidate. Conversely, an inverse edit can equal the old ACK while
      // an outstanding writer is about to advance it.
      let checked=latest,expected=sharedBoardFingerprint(latest);
      const hasUnconfirmedSave=()=>{
        const current=snapshot.current??latest;
        if(current!==checked){checked=current;expected=sharedBoardFingerprint(current);}
        return remoteSaveInFlight.current||!!queuedRemoteSnapshot.current||
          acknowledgedSharedContent.current!==expected;
      };
      if(canEdit&&documentSyncEnabled&&hasUnconfirmedSave()){
        const until=Date.now()+8000;
        while(boardMounted.current&&Date.now()<until&&hasUnconfirmedSave()){
          const running=remoteSavePromise.current;
          if(running){
            await Promise.race([
              running.catch(()=>{}),
              new Promise<void>(resolve=>window.setTimeout(resolve,220)),
            ]);
          }else{
            await new Promise<void>(resolve=>window.setTimeout(resolve,140));
          }
        }
        if(hasUnconfirmedSave()){
          if(localBackupPending.current)await Promise.race([localBackupPending.current,new Promise<void>(resolve=>window.setTimeout(resolve,1000))]);
          const reason=saveFailure.current;
          if(selfhostMode)selfhostLogBoardSync(boardSummary.id,{event:"save_exit_unconfirmed",version:remoteVersion.current??0,
            status:reason?.status??0,save_stage:boardSaveStage(reason?.step??saveStep.current),local_backup_valid:localBackupValid.current,pending:true});
          const confirmed=window.confirm(unconfirmedSaveNotice(localBackupValid.current));
          if(!confirmed)return;
        }
      }
      if(localBackupPending.current)await Promise.race([localBackupPending.current,new Promise<void>(resolve=>window.setTimeout(resolve,1000))]);
      if(logout)onLogout();else onBackToBoards();
    }finally{
      if(boardMounted.current)setLeavingBoard(false);
    }
  };

  // Android's physical Back button must follow the same save path as «Доски».
  useEffect(()=>{
    const back=(event:Event)=>{event.preventDefault();void saveBeforeLeaving(false);};
    window.addEventListener("lektrus:board-native-back",back);
    return ()=>window.removeEventListener("lektrus:board-native-back",back);
  });

  const openHistory=async()=>{
    if(!historyEnabled){setNotice("История версий доступна зарегистрированным участникам при серверной синхронизации");return}
    setHistoryOpen(true);setHistoryBusy(true);setHistoryError("");
    try{setHistoryRows(await listBoardHistory(boardSummary.id,100))}
    catch(error){setHistoryError(error instanceof Error?error.message:"Не удалось загрузить историю")}
    finally{setHistoryBusy(false)}
  };
  const restoreHistoryVersion=async(entry:BoardHistoryEntry)=>{

    if(!canEdit||!membershipCanSend()){setNotice("У вас доступ только для просмотра");return}
    if(isStudent&&!isBoardOwner){setNotice("Восстановление всей доски доступно только владельцу или преподавателю");return}
    if(!window.confirm(`Восстановить версию №${entry.version}? Текущее состояние останется в истории после следующего сохранения.`))return;
    setHistoryBusy(true);setHistoryError("");
    try{
      const data=parseDocument(JSON.stringify(await getBoardHistoryVersion(boardSummary.id,entry.version)));
      // The history result belongs to the permission window that requested it.
      // Keep the historical version available for a fresh explicit operation.
      if(!membershipCanSend()||!applyDocument(data))throw Error("Права изменились. Версия осталась в истории. Откройте её заново.");
      setHistoryOpen(false);
      setNotice(`Версия №${entry.version} восстановлена. Изменение будет сохранено как новая версия.`);
    }catch(error){setHistoryError(error instanceof Error?error.message:"Не удалось восстановить версию")}
    finally{setHistoryBusy(false)}
  };

  const exportBoard = async () => {
    const data: DocumentData = packDocumentInk({
      version: 1,
      title,
      view,
      background:boardBackground,backgroundShared:backgroundIsShared,subject:lectrisBoardOrganization.subject,
      items: editing
        ? itemsRef.current.map((i) =>
            i.id === editing ? { ...i, text: draft } : i,
          )
        : itemsRef.current,
    });
    try {
      setNotice("Подготавливаем переносимую копию…");
      const {document,assets}=await portableContents(data,readBoardAsset);
      const bundle: PortableBoardBundle = {
        format: "onlinerepetitor-board",
        version: 2,
        app: "OnlineRepetitor",
        exportedAt: new Date().toISOString(),
        document,
        assets,
      };
      validatePortableBundle(bundle);
      const saved = await saveExport(new Blob([JSON.stringify(bundle)], { type: "application/octet-stream" }), safeBackupName(title));
      if (!saved) { setNotice("Сохранение отменено"); return; }
      setNotice(assets.length ? `Копия скачана вместе с вложениями: ${assets.length}` : "Копия доски скачана");
    } catch {
      setNotice("Не удалось подготовить переносимую копию");
    }
  };

  const display = (next: Item[],immediate=false) => {

    journalActivity.current();
    const synced = syncBoundConnectors(next);
    const active=gesture.current;
    if(active&&canEdit&&active.ids.length&&
      (active.mode==="drag"&&active.dragging ||
       active.mode==="hand-smart"&&active.dragging&&active.handMoveSelection ||
       active.mode==="resize"||active.mode==="rotate"||
       active.mode==="connector-end")){
      const origins=getGestureOrigins(active);
      const poses:BoardObjectPose[]=[];
      for(const index of gestureIndices.current.get(active)??[]){
        const item=synced[index];
        if(item&&origins.has(item.id))
          poses.push(toBoardObjectPose(item,origins.get(item.id)!));
      }
      if(poses.length>0)workChannel.current?.publishTransform(poses);
    }
    // Keep model state synchronous for pointer math, but paint at most once per frame.
    // This prevents 100+ React renders/sec on fast mouse/touch drags.
    if(assistantClipboard.current&&!clipboardSourceStillCurrent(assistantClipboard.current,synced))assistantClipboard.current=null;
    itemsRef.current = synced;
    // Explicit undo/cancel restores an ID. Do not retain its deletion intent.
    if(localInkDeletes.current.size)for(const item of synced)localInkDeletes.current.delete(item.id);
    if(immediate){
      if(displayFrame.current!==null)cancelAnimationFrame(displayFrame.current);
      displayFrame.current=null;
      pendingDisplayItems.current=null;
      setItems(synced);
      return;
    }
    pendingDisplayItems.current = synced;
    if (displayFrame.current != null) return;
    displayFrame.current = requestAnimationFrame(() => {
      displayFrame.current = null;
      const pending = pendingDisplayItems.current;
      pendingDisplayItems.current = null;
      if (pending) setItems(pending);
    });
  };
  // Both eraser modes modify the permanent document, at most once per frame.
  // Only the newly swept segments are processed; never replay the whole gesture.
  const captureInkCommitCursor=(gestureId:string,p:Point)=>{
    if(adminHidden)return;
    const cursor=cursorChannel.current?.commitCursor?.(p.x,p.y);
    lastInkCursor.current=cursor?{gesture:gestureId,cursor}:null;
    if(!cursor)cursorChannel.current?.sendCursor(p.x,p.y);
  };
  const paintDurableEraser=()=>{
    const g=eraserSession.current;
    if(!g||!g.path.length||!canEdit||!membershipCanSend())return;
    const path=g.path;
    g.path=[];
    const before=itemsRef.current;
    const erased=measureBoardWork("eraser_geometry",()=>eraseInkAlongPath(before,path,g.weight/2,
      item=>canRemoveBoardItem(item,authUser.id,isStudent,isBoardOwner),g.mode));
    const sweep=eraserSweepBounds(path);
    let withStickers:Item[]|undefined;
    for(let i=0;i<erased.length;i++){
      const item=erased[i];
      if(item.kind!=="sticky"||item.hidden||item.locked||!canTransformBoardObject(item))continue;
      const next=eraseStickerInk(item,path,g.weight/2,g.mode,sweep);
      if(next!==item){withStickers??=erased.slice();withStickers[i]=next;}
    }
    const changed=withStickers??erased;
    if(changed===before){
      // Moving through blank space has no document change to commit. Do not
      // overtake a checkpoint that still contains an actual erase.
      if(!remoteSaveInFlight.current&&inkCheckpointTimer.current===null&&!adminHidden)
        cursorChannel.current?.sendCursor(g.last.x,g.last.y);
      return;
    }
    captureInkCommitCursor("erase:"+g.id,g.last);
    // A cut creates new IDs. Authorize those fragments exactly as commit()
    // does, before any intermediate checkpoint reaches the server.
    const existing=new Set(before.map(item=>item.id));
    const surviving=new Set(changed.map(item=>item.id));
    for(const item of before)if(isInkItem(item)&&!surviving.has(item.id))localInkDeletes.current.add(item.id);
    const next=changed.map(item=>existing.has(item.id)?item:{...item,createdBy:authUser.id});
    g.changed=true;
    display(next,true);
    updateInkSnapshot();
    scheduleInkCheckpoint();
  };
  const settleEraserRemote=()=>{
    if (!remoteSaveInFlight.current && deferredRemote.current) {
      const delayed = deferredRemote.current;
      deferredRemote.current = null;
      // Pointer-up/cancel already finalized the gesture. Reconcile now,
      // before any queued microtask can save with the old expected version.
      receiveRemote.current(delayed);
    }
  };
  const cancelEraser=()=>{
    const g=eraserSession.current;
    if(!g)return;
    cancelInkCheckpoint();
    eraserSession.current=null;
    if(g.changed){
      // An interrupted touch must undo only its own eraser gesture.
      lastInkGesture.current=null;
      // Restoring deleted IDs is an insertion under the server's author policy.
      const present=new Set(itemsRef.current.map(item=>item.id));
      const restored=g.before.map(item=>isStudent&&!isBoardOwner&&isInkItem(item)&&!present.has(item.id)?{...item,createdBy:authUser.id}:item);
      display(restored,true);
      updateInkSnapshot();
      flushSave();
    }
    settleEraserRemote();
  };
  const recordEraserPoint=(point:Point)=>{
    const g=eraserSession.current;
    if(!g||!membershipCanSend())return;
    if(Math.hypot(point.x-g.last.x,point.y-g.last.y)<=.1)return;
    if(!g.path.length)g.path.push(g.last);
    g.path.push(point);
    g.last=point;
    if(inkPaintFrame.current!==null)return;
    inkPaintFrame.current=requestAnimationFrame(()=>{
      inkPaintFrame.current=null;
      // Like the pen, keep the model/snapshot synchronous but let React
      // batch the actual paint with other updates in this frame. Pointer-up
      // still commits synchronously; the live checkpoint is unchanged.
      measureBoardWork("eraser_frame",paintDurableEraser);
    });
  };
  const finishEraser=(point:Point|null)=>{
    const g=eraserSession.current;
    if(!g)return;
    if(point)recordEraserPoint(point);
    cancelInkCheckpoint();
    paintDurableEraser();
    cancelInkCheckpoint();
    eraserSession.current=null;
    if(g.changed){
      // One undo operation, with all intermediate samples already in the model.
      measureBoardWork("eraser_finish",()=>flushSync(()=>commit(itemsRef.current,{immediatePaint:true,previousItems:g.before})));
      updateInkSnapshot();
      flushSave();
    }
    settleEraserRemote();
  };
  const currentDocument = (): DocumentData => packDocumentInk({
    version: 1,
    title,
    view,
    background:boardBackground,
    backgroundShared:backgroundIsShared,
    subject:lectrisBoardOrganization.subject,
    items: editing
      ? itemsRef.current.map((i) =>
          i.id === editing ? { ...i, text: draftRef.current } : i,
        )
      : itemsRef.current,
  });
  const applyDocument = (data: DocumentData, fromRemote = false) => {

    // An old async import/history callback may finish AFTER regrant. It must
    // not mutate the new local model and trigger a new epoch's autosave.
    if(!fromRemote&&(!canEdit||!membershipCanSend())){
      setNotice("Права доступа изменились. Попробуйте ещё раз.");return false;
    }
    if(!fromRemote&&isStudent&&!isBoardOwner){
      setNotice("Замена всей доски доступна только преподавателю");
      return false;
    }
    if(!fromRemote&&!canChangeBoardMetadata)data={...data,title,subject:lectrisBoardOrganization.subject};
    closeBoardAi(); // full document replacement is a new assistant/clipboard scope
    end(true);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    textEditSession.current=null;
    setEditing(null);
    setSelected([]);
    setSpace(false);
    // Applying local or remote board data must never change the chosen tool.
    setTitle(data.title);
    setBoardBackground(normalizeBoardBackground(data.background));
    setBackgroundIsShared(data.backgroundShared!==false);
    setLectrisBoardOrganization(current=>({...current,subject:typeof data.subject==="string"?normalizeLektrusSubject(data.subject):""}));
    if (!fromRemote) setView(data.view);
    const allItems = expandDocumentInk(data);
    display(allItems);
    history.current = [allItems];
    index.current = 0;
    personalHistory.current={entries:[],cursor:0};
    snapshot.current = data;
    setSaveBlocked(false);
    if (!fromRemote) flushSave();
    return true;
  };
  const importBoard = async (file: File) => {
    if (importBusy||demoMode) return;
    if (!canEdit||!membershipCanSend()) { setNotice("У вас доступ только для просмотра"); return; }
    if (isStudent&&!isBoardOwner) { setNotice("Импорт с заменой доски доступен только владельцу или преподавателю"); return; }
    setImportBusy(true);
    try {
      if (file.size > 120 * 1024 * 1024) throw new Error("Файл больше 120 МБ");
      const raw = await file.text();
      const requireCurrentImport=()=>{
        if(!boardMounted.current||!membershipCanSend())
          throw Error("Права изменились. Исходный файл не изменён. Откройте его заново.");
      };
      requireCurrentImport();
      let data: DocumentData;
      let bundledAssets: { id: string; data: string }[] = [];
      try {
        const parsed = JSON.parse(raw);
        if (parsed?.format === "onlinerepetitor-board") {
          const bundle = validatePortableBundle(parsed);
          data = parseDocument(JSON.stringify(bundle.document));
          bundledAssets = bundle.assets;
        } else if (parsed?.format === "interactive-board-bundle" && parsed?.document) {
          data = parseDocument(JSON.stringify(parsed.document));
          bundledAssets = Array.isArray(parsed.assets)
            ? parsed.assets.filter((a: unknown): a is { id: string; data: string } =>
                !!a && typeof a === "object" && typeof (a as { id?: unknown }).id === "string" && typeof (a as { data?: unknown }).data === "string",
              )
            : [];
        } else {
          data = parseDocument(raw);
        }
      } catch {
        data = parseDocument(raw);
      }

      if (
        !window.confirm(
          `Открыть «${data.title || "Без названия"}» (${data.items.length} объектов)? Текущая доска будет заменена; её копию можно вернуть кнопкой «До импорта».`,
        )
      )
        return;
      const before = currentDocument();
      if (saveBlocked) {
        const damaged = localStorage.getItem(storageKey);
        if (damaged) localStorage.setItem(storageKey + ".damaged-backup", damaged);
      }
      localStorage.setItem(
        storageKey + ".before-import",
        JSON.stringify(before),
      );
      setPrevious(before);
      const importedIds = new Map<string, StoredAttachment>();
      for (const asset of bundledAssets) {
        if (importedIds.has(asset.id) || !data.items.some(item => item.assetId === asset.id)) continue;
        try {
          if (!asset.data.startsWith("data:")) throw new Error("Некорректное вложение в копии");
          const blob = await fetch(asset.data).then(r => r.blob());
          requireCurrentImport();
          const item = data.items.find(item => item.assetId === asset.id);
          const id = createId();
          const mime=await putAsset(id, item?.kind === "pdf" ? blob.slice(0, blob.size, "application/pdf") : blob, boardSummary.id, false, true);
          requireCurrentImport();
          importedIds.set(asset.id, {assetId:id,mime});
        } catch (error) {
          // Preserve v19 local imports even when one attachment is damaged.
          if (documentSyncEnabled) throw error;
        }
      }
      requireCurrentImport();
      data=withStoredAttachments(data,importedIds);
      await ensureBoardAssets(boardSummary.id, data);
      requireCurrentImport();
      if(!applyDocument(data))throw Error("Права изменились. Исходный файл не изменён. Откройте его заново.");
      setNotice(
        bundledAssets.length
          ? `Доска восстановлена вместе с вложениями: ${bundledAssets.length}`
          : "Копия восстановлена",
      );
    } catch (error) {
      setNotice(
        "Импорт отменён: " +
          (error instanceof Error
            ? error.message
            : "не удалось прочитать файл"),
      );
    }finally{setImportBusy(false)}
  };
  const commit = (next: Item[], options?:{labSimulation?:boolean;immediatePaint?:boolean;previousItems?:Item[];objectBaseline?:Item[];historyBaseline?:Item[];publishLiveEdits?:boolean;nativeEraseOrder?:boolean}) => {
    if (!canEdit || !membershipCanSend()) { setNotice("У вас доступ только для просмотра"); return false; }
    if(boardResumePendingRef.current){setNotice("Сверяем изменения с сервером. Повторите действие после подключения.");return false;}
    if(!options?.previousItems){lastInkGesture.current=null;lastInkCursor.current=null;}
    const current=options?.previousItems??options?.objectBaseline??itemsRef.current;
    // Central destructive-action gate covers keyboard, toolbar, eraser,
    // selected instruments and other paths that do not call deleteSelected().
    const blocked=blockedBoardItemRemovals(current,next,authUser.id,isStudent,isBoardOwner);
    if(blocked.length){
      setNotice("Нельзя удалить чужую работу или задание преподавателя");
      return false;
    }
    if(blockedBoardImageCrops(current,next,authUser.id,isStudent,isBoardOwner).length){
      setNotice("Нельзя обрезать чужое изображение");return false;
    }
    // Native connector geometry is derived at read time. Never turn a
    // target's edit or deletion into an implicit write to another object.
    const normalized = stampNewBoardItemAuthors(current,(syncBoundConnectors(next)),authUser.id);
    if(isStudent&&!isBoardOwner&&blockedStudentObjectEdits(current,normalized,authUser.id).length){
      if(options?.objectBaseline)display(current,true);
      setNotice("Это изменение защищено преподавателем");return false;
    }

    // Most drawing gestures only add/remove strokes. Compare identities first,
    // and serialize only genuinely changed items instead of megabytes of ink.
    const baseline = options?.previousItems??options?.objectBaseline??(usePersonalUndo?current:history.current[index.current]);
    const unchanged=baseline?.length === normalized.length &&
        normalized.every((item, pos) => item === baseline[pos] ||
          JSON.stringify(item) === JSON.stringify(baseline[pos]));
    if(unchanged&&!options?.historyBaseline)return false;
    const isLabSimulation=options?.labSimulation===true;
    if(usePersonalUndo&&!isLabSimulation){
      const own=options?.historyBaseline?personalBoardEdit(options.historyBaseline,normalized):personalBoardEdit(current,normalized);
      if(unchanged&&!own)return false;
      if(own){
        if(options?.nativeEraseOrder)own.nativeEraseOrder={before:current.map(item=>item.id),after:normalized.map(item=>item.id)};
        if(options?.previousItems&&lastInkGesture.current?.startsWith("erase:")){
          own.inkGesture=lastInkGesture.current;
          const covered=coveredEraseRoots.current.get(own.inkGesture);
          if(covered?.size)own.coveredInkRoots=[...covered];
        }
        const stack=personalHistory.current;
        stack.entries=[...stack.entries.slice(0,stack.cursor),own].slice(-80);
        stack.cursor=stack.entries.length;
      }
    }
    labSimulationOnly.current=isLabSimulation;
    if(!isLabSimulation)labCheckpointStartedAt.current=null;
    const nextHistory=appendBoardSnapshotHistory(history.current,index.current,normalized,usePersonalUndo,isLabSimulation);
    history.current=nextHistory.entries;
    index.current=nextHistory.cursor;
    // Every committed non-ink object edit takes the same low-latency path,
    // not just the few subject editors that already emit specialized deltas.
    // Durable document saves remain authoritative and retain permissions/undo.
    if(options?.publishLiveEdits!==false&&!options?.previousItems&&workChannel.current){
      const beforeById=getCurrentItemIndex(current);
      for(const item of normalized){
        const before=beforeById.get(item.id);
        if(!before||before===item)continue;
        if(isInkItem(item))continue;
        const ops=boardObjectLiveOps(before,item);
        if(ops.length)workChannel.current.publishEdit(item.id,ops);
      }
    }
    display(normalized,options?.immediatePaint===true);
    // React paints the committed items on the next frame. Keep the persistence
    // snapshot synchronous so navigating away immediately cannot save the old
    // document or make a new science object revert to generic coordinates.
    if(snapshot.current && !saveBlocked){
      snapshot.current=packDocumentInk({...snapshot.current,
        subject:lectrisBoardOrganization.subject,items:normalized});
      if(selfhostMode&&documentSyncEnabled&&!isLabSimulation&&!options?.previousItems){
        const before=getCurrentItemIndex(current),after=getCurrentItemIndex(normalized);
        const added=normalized.filter(item=>!before.has(item.id)&&!isInkItem(item)).length;
        const removed=current.filter(item=>!after.has(item.id)&&!isInkItem(item)).length;
        const changed=normalized.filter(item=>!isInkItem(item)&&before.has(item.id)&&before.get(item.id)!==item&&JSON.stringify(before.get(item.id))!==JSON.stringify(item)).length;
        if(added||removed||changed||current.some((item,i)=>normalized[i]?.id!==item.id)){
          selfhostLogBoardSync(boardSummary.id,{event:"object_change",version:remoteVersion.current??0,added,changed,removed,count:normalized.length});
          // A completed object operation must not wait for a React render,
          // background animation frame, or a later gesture to be persisted.
          queueMicrotask(()=>{if(boardMounted.current)flushSave()});
        }
      }
    }
    return true;
  };
  // Paint the actual document item, not a second canvas that expires.
  // Local paint follows animation frames; network checkpoints are coalesced
  // through the same version-checked save queue as other board operations.
  const cancelInkCheckpoint=()=>{
    if(inkCheckpointTimer.current!==null)clearTimeout(inkCheckpointTimer.current);
    inkCheckpointTimer.current=null;
    if(inkPaintFrame.current!==null)cancelAnimationFrame(inkPaintFrame.current);
    inkPaintFrame.current=null;
  };
  const updateInkSnapshot=()=>{
    if(saveBlocked)return;
    // The document is already normalized. Avoid repacking all unchanged ink on every paint.
    snapshot.current=snapshot.current?{...snapshot.current,items:itemsRef.current}:currentDocument();
  };
  const scheduleInkCheckpoint=()=>{
    if(!membershipCanSend()||saveBlocked||demoMode||layoutEditing||!canEdit||inkCheckpointTimer.current!==null)return;
    inkCheckpointTimer.current=setTimeout(()=>{
      inkCheckpointTimer.current=null;
      if(!membershipCanSend())return;
      const g=gesture.current;
      if((g?.mode!=="draw"||!g.ink||g.inkInterrupted)&&!eraserSession.current)return;
      if(!snapshot.current)return;
      // Send on the leading edge, then respect the shared write-rate budget.
      // Local backup remains independent of the transport window.
      const now=Date.now();
      inkLastCheckpoint.current=now;
      if(now-inkLastBackup.current>=1000||!documentSyncEnabled){
        inkLastBackup.current=now;flushSave();
      }else void pushRemoteSnapshot(snapshot.current);
    },Math.max(0,DURABLE_INK_SYNC_MS-(Date.now()-inkLastCheckpoint.current)));
  };
  const paintDurableInk=(g:Gesture)=>{
    if(!g.ink||g.inkInterrupted||!canEdit||!membershipCanSend())return;
    const next=writeDurableInk(itemsRef.current,g.ink,g.path,g.view.zoom,authUser.id,g.sticker?.id);
    if(next===itemsRef.current)return;
    captureInkCommitCursor(g.ink.id,g.path[g.path.length-1]);
    display(next,true);
    updateInkSnapshot();
    scheduleInkCheckpoint();
  };
  const scheduleDurableInkPaint=()=>{
    if(inkPaintFrame.current!==null)return;
    inkPaintFrame.current=requestAnimationFrame(()=>{
      inkPaintFrame.current=null;
      const g=gesture.current;
      // Update the synchronous draft immediately, but do not force a full
      // synchronous React commit on every input frame. Incoming committed
      // changes have their own urgent render path, even without a cursor.
      if(g?.mode==="draw")paintDurableInk(g);
    });
  };
  const finishDurableInk=(g:Gesture,cancel:boolean)=>{
    cancelInkCheckpoint();
    setActiveDrawingId(null);
    if(!g.ink||g.inkInterrupted)return;
    const identity={id:g.ink.id,stickerId:g.sticker?.id};
    const before=removeDurableInk(itemsRef.current,identity);
    if(cancel){
      lastInkGesture.current=null;
      display(before,true);
      updateInkSnapshot();flushSave();
      return;
    }
    // One local undo step for the entire gesture, even if many durable
    // checkpoints were already acknowledged while the pointer was down.
    const baseline=history.current[index.current];
    if(baseline&&hasDurableInk(baseline,identity))
      history.current[index.current]=removeDurableInk(baseline,identity);
    const next=writeDurableInk(itemsRef.current,g.ink,g.path,g.view.zoom,authUser.id,g.sticker?.id);
    captureInkCommitCursor(g.ink.id,g.path[g.path.length-1]);
    flushSync(()=>commit(next,{immediatePaint:true,previousItems:before}));
    updateInkSnapshot();flushSave();
  };
  const autoFitExistingImage=(id:string,crop:Item["imageCrop"],sourceAspect:number,assetId?:string)=>{
    const current=itemsRef.current.find(item=>item.id===id&&item.kind==="image");
    if(!current||current.imageCrop||current.hidden||current.assetId!==assetId||!canCropImage(current)||
       !Number.isFinite(sourceAspect)||sourceAspect<=0)return;

    const reframe=crop?placeImageCrop(current,crop):current;
    const visibleRatio=sourceAspect*(crop?.width??1)/(crop?.height??1);
    const fitted=fitImageFrameAspect(reframe,visibleRatio);
    if(!crop&&fitted===current)return;
    // Undo/redo and collaboration see one ordinary, reversible operation.
    commit(itemsRef.current.map(item=>item.id===id?{
      ...item,...fitted,imageSourceAspect:sourceAspect
    }:item));
  };
  const finishEdit = (cancel=false) => {
    if (!editing) return;
    const session=textEditSession.current;
    if(!session||session.id!==editing)return;
    const editedItem = itemsRef.current.find((item) => item.id === editing);
    textEditSession.current=null;
    if(!editedItem||editedItem.locked||!canEdit){setEditing(null);return;}
    const value=cancel?session.before:draftRef.current;

    const nextText = editedItem.kind === "frame"
      ? value.replace(/\s*\n+\s*/g, " ").replace(/\s{2,}/g, " ").trim().slice(0, 120)
      : value;
    const next=itemsRef.current.map(item=>item.id===editing?{...item,text:nextText}:item);
    // A peer revision may already have folded our autosaved draft into
    // itemsRef. Still record one inverse for the entire local typing action,
    // using the latest geometry/metadata and the pre-action text only.
    const historyBaseline=cancel||!session.changed?next:itemsRef.current.map(item=>
      item.id===editing?{...item,text:session.before}:item);
    if(cancel)workChannel.current?.publishEdit(editing,[{path:["text"],kind:"set",value:nextText}]);
    commit(next,usePersonalUndo?{historyBaseline}:undefined);
    draftRef.current = nextText;
    setDraft(nextText);
    setEditing(null);
  };
  const startEdit = (item: Item) => {

    if (!canEdit) { setNotice("У вас доступ только для просмотра"); return; }
    if (item.kind !== "text" && item.kind !== "frame" && item.kind !== "comment") return;
    const stored=itemsRef.current.find(candidate=>candidate.id===item.id)??item;
    if(isStudent&&!isBoardOwner&&(stored.createdBy!==authUser.id||!canUseBoardCreationTool(item.kind,roleCapabilities))){
      setNotice("Текст преподавателя доступен для чтения");return;
    }
    setSelected([item.id]);
    setTool("select");
    setSpace(false);
    if(editing===item.id&&textEditSession.current?.id===item.id)return;
    textEditSession.current=beginTextEdit(stored.id,stored.text);
    draftRef.current = stored.text;
    setDraft(stored.text);
    setEditing(stored.id);
  };
  const undo = (direction: number) => {
    if (gesture.current || !canEdit || !membershipCanSend() || boardResumePendingRef.current) return;

    if(usePersonalUndo){
      const stack=personalHistory.current;
      const step=direction<0?stack.cursor-1:stack.cursor;
      if(step<0||step>=stack.entries.length)return;
      // Do not undo an unconfirmed erase while the server may tell us that
      // some of its roots were already erased by another participant.
      if(selfhostMode&&(stack.entries[step].inkGesture?.startsWith("erase:")||stack.entries[step].nativeEraseOrder)&&
         (remoteSaveInFlight.current||queuedRemoteSnapshot.current||remoteRetryTimer.current!==null)){
        setNotice("Синхронизируем стирание. Повторите отмену после сохранения.");return;
      }
      const before=itemsRef.current;
      const normalizeHistoryItem=(item:Item):Item=>{
        try{
          // The reader inserts defaults and canonicalizes nested fields.
          // Preserve any additional locally stored fields, while comparing
          // history against the same normalized values as the server.
          return {...item,...parseDocument(JSON.stringify({version:1,title:"",view:{x:0,y:0,zoom:1},items:[item]})).items[0]};
        }catch{return item;}
      };
      const outcome=applyPersonalBoardEdit(itemsRef.current,stack.entries[step],direction<0?"undo":"redo",normalizeHistoryItem);
      if(!outcome.changed){
        // A superseded action cannot block every earlier undo or later redo.
        stack.entries.splice(step,1);
        if(direction<0)stack.cursor=step;
        setNotice("Это действие уже изменено другим участником. Чужие правки не затронуты.");
        return;
      }
      const restored=isStudent&&!isBoardOwner
        ?reattributeRestoredSharedInk(before,outcome.items,stack.entries[step],authUser.id)
        :{items:outcome.items,edit:stack.entries[step]};
      if(blockedBoardItemRemovals(itemsRef.current,restored.items,authUser.id,isStudent,isBoardOwner).length||
         blockedBoardImageCrops(itemsRef.current,restored.items,authUser.id,isStudent,isBoardOwner).length||
         (isStudent&&!isBoardOwner&&blockedStudentObjectEdits(itemsRef.current,restored.items,authUser.id).length)){
        setNotice("Отмена не может изменить защищённую работу другого участника.");
        return;
      }
      // Redo/undo must contain only the fields that actually changed now;
      // a partially conflicted inverse must not later replay a peer edit.
      const actual=direction<0?personalBoardEdit(restored.items,before):personalBoardEdit(before,restored.items);
      if(!actual)return;
      if(restored.edit.nativeEraseOrder){
        const prior=direction<0?restored.items:before,after=direction<0?before:restored.items;
        actual.nativeEraseOrder={before:prior.map(item=>item.id),after:after.map(item=>item.id)};
        const surviving=new Set(restored.items.map(item=>item.id));
        for(const item of before)if(isInkItem(item)&&!surviving.has(item.id))localInkDeletes.current.add(item.id);
      }
      stack.entries[step]=actual;
      stack.cursor=direction<0?step:step+1;
      display(restored.items);
      if(snapshot.current&&!saveBlocked){
        snapshot.current=packDocumentInk({...snapshot.current,items:restored.items});
        lastInkGesture.current=null;lastInkCursor.current=null;
        if(selfhostMode)queueMicrotask(()=>{if(boardMounted.current)flushSave()});
      }
      history.current=[restored.items];index.current=0;
      setSelected([]);
      if(outcome.conflicts)setNotice("Отменены только ваши изменения. Более поздние чужие правки сохранены.");
      return;
    }
    const next = index.current + direction;
    if (next < 0 || next >= history.current.length) return;
    // History snapshots describe our change, not a license to replace the
    // entire present-day board. Rebase the inverse/redo over live remote items.
    const rebased=mergeBoardItems(
      history.current[index.current],history.current[next],itemsRef.current);
    if(blockedBoardItemRemovals(itemsRef.current,rebased,authUser.id,isStudent,isBoardOwner).length){
      setNotice("Отмена не может удалить чужую работу");return;
    }
    if(blockedBoardImageCrops(itemsRef.current,rebased,authUser.id,isStudent,isBoardOwner).length){
      setNotice("Нельзя обрезать чужое изображение");return;
    }
    index.current = next;
    display(rebased);
    if(snapshot.current&&!saveBlocked){
      snapshot.current=packDocumentInk({...snapshot.current,items:rebased});
      lastInkGesture.current=null;lastInkCursor.current=null;
      if(selfhostMode)queueMicrotask(()=>{if(boardMounted.current)flushSave()});
    }
    setSelected([]);
  };
  const local = (x: number, y: number): Point => {
    // The board does not move in layout during a pan or pinch. Reading its
    // bounding rect on every finger event forces synchronous layout after the
    // previous composited frame on several Android WebViews.
    const navigation=gesture.current?.mode==="pan" ||
      (gesture.current?.mode==="hand-smart" && !gesture.current.handMoveSelection) ||
      Boolean(pinchState.current);
    const cached=navigation?panBoardBounds.current:null;
    const rect=cached??board.current!.getBoundingClientRect();
    if(navigation&&!cached)panBoardBounds.current={left:rect.left,top:rect.top};
    return { x: x - rect.left, y: y - rect.top };
  };
  const world = (p: Point): Point => ({
    x: (p.x - view.x) / view.zoom,
    y: (p.y - view.y) / view.zoom,
  });
  const prepareAiMaterial=async(prompt:string,fromAssistant=false):Promise<BoardAiPreparedDraft|null>=>{
    if(!canCreateAssignments||!canEdit||!membershipCanSend())throw new Error("Создавать задания может только преподаватель с правом редактирования");
    if(aiGenerationInFlight.current)return null;
    const generation=++aiGeneration.current,scope=aiScopeRef.current;
    aiGenerationInFlight.current=true;setBoardAiGenerating(true);setBoardAiError("");
    aiDraftScope.current="";setBoardAiDraft(null);
    const current=()=>boardMounted.current&&aiGeneration.current===generation&&aiScopeRef.current===scope&&membershipCanSend();
    try{
      await loadCurriculumSubjectModel();
      if(!current())return null;
      const draft=prepareBoardAiDraft(prompt,boardAiSubject,boardAiCount,boardAiLevel,fromAssistant?"assignment":boardAiTool);
      if(!current())return null;
      aiDraftScope.current=scope;setBoardAiDraft(draft);
      // Preserve the original natural prompt, including class and level hints.
      setBoardAiTopic(prompt);setBoardAiSubject(draft.subject);setBoardAiCount(draft.request.count);
      setBoardAiLevel(draft.request.level);setBoardAiTool(draft.request.tool);
      if(fromAssistant)setBoardAiMode("assignment");
      return draft;
    }catch(error){
      if(!current())return null;
      const message=error instanceof Error?error.message:"Не удалось создать материал";
      setBoardAiError(message);throw new Error(message);
    }finally{
      if(aiGeneration.current===generation){aiGenerationInFlight.current=false;if(boardMounted.current)setBoardAiGenerating(false);}
    }
  };
  const generateBoardAi=async()=>{
    try{await prepareAiMaterial(boardAiTopic)}catch{/* Inline error remains visible in the preparation form. */}
  };
  const editAiDraft=(field:"items"|"answers",index:number,value:string)=>{
    setBoardAiError("");setBoardAiDraft(draft=>draft?{...draft,[field]:draft[field].map((old,i)=>i===index?value:old)}:null);
  };
  const insertBoardAi=()=>{
    const draft=boardAiDraft;
    if(!draft||aiGenerationInFlight.current||aiAssistantInFlight.current)return;
    try{
      if(!boardMounted.current||!canCreateAssignments||!canEdit||!membershipCanSend()||aiDraftScope.current!==aiScopeRef.current)throw new Error("Права изменились. Подготовьте новый черновик.");
      if(saveBlocked||boardResumePendingRef.current)throw new Error("Доска пока не готова к сохранению. Черновик сохранён в окне; повторите после восстановления.");
      const rect=board.current?.getBoundingClientRect();if(!rect)throw new Error("Не удалось определить область доски");
      const center=world({x:rect.width/2,y:rect.height/2});
      const created=boardItemsForAiDraft(draft,center,createId);
      if(!commit([...itemsRef.current,...created]))throw new Error("Материал не применён. Проверьте права и состояние доски; черновик не утрачен.");
      try{recordLocalAiGeneration()}catch{/* A local usage counter cannot invalidate a committed edit. */}
      setSelected(created.map(item=>item.id));setTool("select");fitToBounds(boardItemBounds(created),120);
      closeBoardAi();setNotice(`Материал добавлен на доску · ${draft.items.length}. Сохранение выполняется обычным способом.`);
    }catch(error){setBoardAiError(error instanceof Error?error.message:"Не удалось добавить материал")}
  };

  const aiTransferHandledRef = useRef<string|null>(null);
  const transferReady=(!demoMode&&canCreateAssignments);
  useEffect(()=>{
    if(!transferReady)return;
    const transfer=peekAiBoardTransfer();
    if(!transfer||aiTransferHandledRef.current===transfer.queuedAt)return;
    const rect=board.current?.getBoundingClientRect();
    if(!rect)return;
    aiTransferHandledRef.current=transfer.queuedAt;
    const center=world({x:rect.width/2,y:rect.height/2});
    const created=createAiBoardItems(transfer.draft,center,createId);
    if(!created.length){aiTransferHandledRef.current=null;setNotice("Не удалось разобрать AI-черновик");return}
    if(!commit([...itemsRef.current,...created])){aiTransferHandledRef.current=null;return;}
    // Never consume a rejected draft or a newer transfer from another tab.

    const complete=()=>{
      if(peekAiBoardTransfer()?.queuedAt===transfer.queuedAt)clearAiBoardTransfer();
      if(!boardMounted.current)return;
      setSelected(created.map(x=>x.id));setTool("select");
      setNotice(created.length===1?"AI-материал добавлен на доску":`AI-материалы добавлены на доску · ${created.length}`);
    };
    complete();
  },[boardSummary.id,transferReady]);

  const zoom = (factor: number, anchor?: Point) => {
    if (gesture.current) return;
    const rect = board.current?.getBoundingClientRect();
    if (!rect) return;
    const p = anchor ?? { x: rect.width / 2, y: rect.height / 2 };
    setView((v) => {
      const z = Math.max(0.1, Math.min(8, v.zoom * factor));
      return {
        zoom: z,
        x: p.x - ((p.x - v.x) * z) / v.zoom,
        y: p.y - ((p.y - v.y) * z) / v.zoom,
      };
    });
  };

  const viewForBounds = (bounds: Bounds | null, padding = 90):View|null => {
    const surface=board.current;
    if (!surface || !bounds) return null;
    const rect=surface.getBoundingClientRect();
    const sidePanels=Array.from(surface.closest(".workspace")?.querySelectorAll<HTMLElement>(
      ".toolbar.compact-toolbar,.layers-panel,.search-panel,.lectris-object-inspector")??[])
      .filter(panel=>getComputedStyle(panel).visibility!=="hidden")
      .map(panel=>{const r=panel.getBoundingClientRect();return {x:r.left-rect.left,y:r.top-rect.top,width:r.width,height:r.height};});
    return fitBoardCamera(bounds,rect,padding,sidePanels);
  };
  const fitToBounds = (bounds: Bounds | null, padding = 90) => {
    const target=viewForBounds(bounds,padding);if(target)setView(target);
  };

  const startBoardOcr=async()=>{
    if(!ocrSelected?.assetId||!ocrSourceKey||!membershipCanSend()||agentEditorEvidence.current.length||gesture.current||eraserSession.current||boardAssistantBusy||aiGenerationInFlight.current)return;
    if(!renderedOcrImageVisible(board.current,ocrSelected.id)){setNotice("Покажите изображение целиком, дождитесь загрузки и уберите перекрывающие инструменты.");return;}
    clearBoardOcr();pendingExperiment.current=null;pendingBoardAgentPlan.current=null;pendingObjectResponse.current=null;aiTutorDialogue.current=null;
    const generation=ocrGeneration.current,key=ocrSourceKey,item=ocrSelected,controller=new AbortController(),formulaRevision=remoteVersion.current;ocrAbort.current=controller;
    const isCurrent=()=>!controller.signal.aborted&&boardMounted.current&&membershipCanSend()&&ocrGeneration.current===generation&&ocrSourceKeyRef.current===key&&
      itemsRef.current.filter(value=>value.id===item.id).length===1&&JSON.stringify(itemsRef.current.find(value=>value.id===item.id))===JSON.stringify(item)&&agentSelectionRef.current.length===1&&agentSelectionRef.current[0]===item.id&&!gesture.current&&!eraserSession.current&&!agentEditorEvidence.current.length&&!boardResumePendingRef.current&&!fastPanDirty.current&&!viewerPendingPan.current&&renderedOcrImageVisible(board.current,item.id);
    ocrActiveFence.current=isCurrent;
    ocrFenceTimer.current=setInterval(()=>{if(!ocrActiveFence.current){if(ocrFenceTimer.current!==null)clearInterval(ocrFenceTimer.current);ocrFenceTimer.current=null;}else if(!ocrActiveFence.current())clearBoardOcr();},100);
    setOcrView({status:"running",text:"",progress:0});
    const deadline=setTimeout(()=>{if(isCurrent()){ocrActiveFence.current=null;setOcrView({status:"error",text:"Превышено время подготовки и распознавания изображения."});controller.abort();}},45000);
    try{
      const [{createLocalOcr},{visibleOcrRaster}]=await Promise.all([import("./aiBoardOcr"),import("./aiBoardOcrRaster")]);
      if(!isCurrent())throw Error("Выбор изменился.");
      const blob=await getOcrBoardAsset(item.assetId!,boardSummary.id,authUser.id,controller.signal);
      if(!blob||!isCurrent())throw Error("Оригинал изображения недоступен.");
      const formulaSource=FORMULA_PHOTO_ENABLED&&selfhostMode&&formulaRevision===remoteVersion.current?
        await makeFormulaPhotoSource(item,boardSummary.id,authUser.id,formulaRevision,blob).catch(()=>null):null;
      if(!isCurrent())return;
      const raster=await visibleOcrRaster(blob,item.imageCrop,isCurrent);
      const options={signal:controller.signal,isCurrent,progress:(progress:number)=>{if(isCurrent())setOcrView({status:"running",text:"",progress});}};
      const cropUrl=URL.createObjectURL(new Blob([Uint8Array.from(raster).buffer],{type:"image/png"}));
      ocrCropUrl.current=cropUrl;
      const source={png:raster,options,cropUrl,formulaSource:formulaSource&&remoteVersion.current===formulaRevision?formulaSource:undefined,drafts:{}} as NonNullable<typeof ocrSourceRaster.current>;
      ocrSourceRaster.current=source;
      const result=await createLocalOcr(window.location.origin).recognize(raster,options);
      if(!isCurrent())return;
      source.original=result;source.drafts.original=result.text;
      ocrReview.current={result,options};setOcrView({status:"review",text:result.text,raw:result.text,cropUrl,checked:false,confidence:result.confidence,formulaSource:source.formulaSource,candidate:"original"});
    }catch{
      if(isCurrent()){if(!ocrSourceRaster.current)ocrActiveFence.current=null;setOcrView({status:"error",cropUrl:ocrSourceRaster.current?.cropUrl,text:"Не удалось распознать изображение локально. Проверьте доступность оригинала, формат статичного PNG/JPEG/WebP и качество печатного текста."});}
    }finally{clearTimeout(deadline);}
  };
  const startOcrIlluminationCompare=async()=>{
    const source=ocrSourceRaster.current;if(!source||!source.options.isCurrent()||source.comparisonAttempted||ocrComparisonJob.current||ocrCompare||boardAssistantBusy||ocrView?.status==="running")return;
    source.comparisonAttempted=true;const job={};ocrComparisonJob.current=job;const current=()=>ocrComparisonJob.current===job&&ocrSourceRaster.current===source&&source.options.isCurrent();
    setOcrCompare({status:"running"});setOcrView(old=>old?.status==="review"?{...old,checked:false}:old);
    try{
      const [{proposeIllumination},{createLocalOcr}]=await Promise.all([import("./aiBoardIllumination"),import("./aiBoardOcr")]);
      if(!current())return;const enhanced=await proposeIllumination(source.png,{signal:source.options.signal,isCurrent:current});
      if(!current())return;if(!enhanced){setOcrCompare({status:"none"});return;}
      // Each candidate has its own original worker receipt; the board fence is unchanged.
      const result=await createLocalOcr(window.location.origin).recognize(enhanced,{signal:source.options.signal,isCurrent:source.options.isCurrent});
      if(!current())return;const url=URL.createObjectURL(new Blob([Uint8Array.from(enhanced).buffer],{type:"image/png"}));ocrEnhancedUrl.current=url;source.enhanced=result;source.drafts.enhanced=result.text;setOcrCompare({status:"ready",cropUrl:url,raw:result.text});
    }catch{if(current())setOcrCompare({status:"error"});}finally{if(ocrComparisonJob.current===job)ocrComparisonJob.current=null;}
  };
  const chooseOcrCandidate=(candidate:"original"|"enhanced")=>{
    const source=ocrSourceRaster.current,result=source?.[candidate];if(!source||!result||!source.options.isCurrent()||ocrComparisonJob.current)return;
    if(ocrView?.status==="review"&&ocrView.candidate)source.drafts[ocrView.candidate]=ocrView.text;
    ocrReview.current={result,options:source.options};setOcrView({status:"review",text:source.drafts[candidate]??result.text,raw:result.text,cropUrl:source.cropUrl,confidence:result.confidence,checked:false,formulaSource:source.formulaSource,candidate});
  };
  const applyReviewedOcr=async(action:"solve"|"model")=>{
    const review=ocrReview.current,text=ocrView?.text;
    if(ocrComparisonJob.current||!review||ocrView?.status!=="review"||!ocrView.checked||!text||!review.options.isCurrent())return;
    if(action==="model"&&lectrisBoardOrganization.subject!=="Физика"){setNotice("Модель по тексту доступна на доске предмета «Физика».");return;}
    ocrReview.current=null;ocrSourceRaster.current=null; // claim the single-use review and disable candidate switches before the await
    let checked:string;try{const {acceptReviewedOcr}=await import("./aiBoardOcr");checked=acceptReviewedOcr(review.result,text,review.options);}catch{if(review.options.isCurrent())clearBoardOcr();return;}
    if(!review.options.isCurrent())return;
    if(ocrCropUrl.current){URL.revokeObjectURL(ocrCropUrl.current);ocrCropUrl.current=null;}
    if(ocrEnhancedUrl.current){URL.revokeObjectURL(ocrEnhancedUrl.current);ocrEnhancedUrl.current=null;}ocrSourceRaster.current=null;setOcrCompare(null);
    setOcrView(null);aiTutorDialogue.current=null;
    const append=(message:string)=>setBoardAssistantMessages(old=>[...old,{id:createId(),role:"assistant" as const,text:message}].slice(-30));
    if(action==="solve"){
      // OCR output is untrusted data, never a board command. The finite
      // tutor receives no selected objects or previous dialogue context.
      const answer=resolveBoardTutorTurn("Реши: "+checked,{kind:"unknown"},[],[],null);
      append(answer?.text??"Проверенный текст не соответствует поддерживаемому виду учебной задачи.");ocrActiveFence.current=null;
      return;
    }
    const parsed=parseExperimentCondition(checked);
    if(!parsed.ok){append(parsed.message);ocrActiveFence.current=null;return;}
    if(!review.options.isCurrent()||!canUseBoardCreationTool("graph",roleCapabilities)||layoutEditing||presentation||saveBlocked||boardResumePendingRef.current||agentEditorEvidence.current.length||gesture.current||eraserSession.current)return;
    const rect=board.current?.getBoundingClientRect();if(!rect)return;
    const made=buildExperiment(parsed.experiment,world({x:rect.width/2,y:rect.height/2}),createId);if(!made)return;
    let item:Item;try{item=parseDocument(JSON.stringify({version:1,title:"Опыт",view:{x:0,y:0,zoom:1},items:[made.item]})).items[0];}catch{return;}
    pendingExperiment.current={item,preview:made.preview,scope:aiScopeRef.current,epoch:membershipWrite.current.epoch,baseline:JSON.stringify(itemsRef.current),selection:JSON.stringify(agentSelectionRef.current),view:JSON.stringify(viewRef.current),imageFence:review.options.isCurrent,expires:Date.now()+120000};
    append("План подготовлен. Ещё ничего не изменено.\n"+made.preview.join("\n")+"\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.");
  };

  const runBoardAssistant = async (rawPrompt: string) => {
    const prompt=rawPrompt.trim();
    if(!/^(?:выполни|подтверди)\s+план[.!]?$/iu.test(prompt))clearBoardOcr();
    if(!prompt||aiAssistantInFlight.current||aiGenerationInFlight.current||!canEdit||!membershipCanSend())return;
    const run=++aiAssistantRun.current,scope=aiScopeRef.current;
    aiAssistantInFlight.current=true;
    const current=()=>boardMounted.current&&aiAssistantRun.current===run&&aiScopeRef.current===scope&&membershipCanSend();
    aiHistoryAtBottom.current=true;setBoardAssistantInput("");
    setBoardAssistantMessages(messages=>[...messages,{id:createId(),role:"user" as const,text:prompt}].slice(-30));
    setBoardAssistantBusy(true);
    const respond=(text:string)=>{if(current())setBoardAssistantMessages(messages=>[...messages,{id:createId(),role:"assistant" as const,text}].slice(-30));};
    function applyItems(next:Item[]){
      if(!current()||layoutEditing||gesture.current||editing||saveBlocked||boardResumePendingRef.current)throw Error("Доска пока не готова к изменению. Повторите после восстановления.");
      if(!commit(next))throw Error("Команда не изменила доску: проверьте права, синхронизацию или состояние объектов.");
    }
    // Resolve the actual rendered selected item separately from the durable
    // write baseline. Live preview/changed study content must never substitute
    // a different answer/row/point for the user's explicit selection.
    const responseContext=():ResponseContext=>{
      const ids=agentSelectionRef.current.slice(),id=ids.length===1?ids[0]:undefined;
      const durable=id?itemsRef.current.find(item=>item.id===id):undefined;
      const rendered=renderedObjectResponseTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,id);
      const safe=Boolean(current()&&canEdit&&!layoutEditing&&!presentation&&!gesture.current&&!eraserSession.current&&!editing&&!saveBlocked&&!boardResumePendingRef.current&&!agentEditorEvidence.current.length&&!pendingMathItem&&!pendingStudyItem&&!subjectBoardSolution&&!studyOpen&&!boardAiDraft&&!linkMediaOpen&&!tableSaveInFlight.current&&!checklistSaving.current);
      return {items:itemsRef.current,selectedIds:ids,boardId:boardSummary.id,membershipEpoch:membershipWrite.current.epoch,canEdit:safe,isStudent,isBoardOwner,actorId:authUser.id,canEditCoordinate:!!durable&&isCoordinatePointGraph(durable)&&!durable.locked&&!structurallyLockedForStudent(durable),createId,renderedItem:rendered};
    };
    const executeResponse=(prepared:Extract<ResponsePrepared,{status:"ready"}>,confirmed:boolean)=>{
      const context=responseContext();
      if(!validateObjectResponse(prepared,context,confirmed)){respond("Видимое задание, выделение или права изменились. Повторите точную команду; ничего не применено.");return;}
      if(!prepared.changed){respond("Ничего не изменено: выбранный объект уже находится в указанном состоянии.");return;}
      // Reject any unrequested normalization side effect BEFORE the native
      // commit. The private preparation's sealed result remains authoritative.
      const normalized=stampNewBoardItemAuthors(itemsRef.current,syncBoundConnectors(prepared.nextItems),authUser.id);
      if(!verifyObjectResponseReadback(prepared,normalized)||!commit(prepared.nextItems,{immediatePaint:true})||!verifyObjectResponseReadback(prepared,itemsRef.current)){
        respond("Не удалось подтвердить точный результат по локальной модели. Проверьте доску; повтор автоматически не выполняется.");return;
      }
      respond(`${prepared.receipt}. Изменение проверено локально; серверное сохранение отдельно.`);
    };
    const nativeCoreContext=():NativeCoreContext|undefined=>{
      if(!current()||!canEdit||layoutEditing||presentation||gesture.current||eraserSession.current||editing||saveBlocked||boardResumePendingRef.current||agentEditorEvidence.current.length||pendingMathItem||pendingStudyItem||subjectBoardSolution||studyOpen||boardAiDraft||linkMediaOpen||fastPanDirty.current||viewerPendingPan.current||Object.keys(remoteObjectPoses).length||Object.keys(remoteLiveItems).length)return;
      const host=board.current,v=viewRef.current;if(!host||host.clientWidth<=0||host.clientHeight<=0||!Number.isFinite(v.zoom)||v.zoom<=0)return;
      // Do not infer the on-screen board from an older writer snapshot.
      if(JSON.stringify(committedDisplayItems)!==JSON.stringify(itemsRef.current))return;
      const visibleIds=new Set(assistantContextItems(committedDisplayItems,true).map(item=>item.id));
      const id=agentSelectionRef.current.length===1?agentSelectionRef.current[0]:undefined;
      const selected=id?itemsRef.current.find(item=>item.id===id):undefined;
      const pdfElement=selected?.kind==='pdf'?host.querySelector<HTMLElement>(`[data-object="${CSS.escape(selected.id)}"]`):null;
      const pdfRect=pdfElement?.getBoundingClientRect(),hostRect=host.getBoundingClientRect();
      const pdfVisible=!!pdfElement&&!!pdfRect&&pdfRect.width>0&&pdfRect.height>0&&pdfRect.right>hostRect.left&&pdfRect.left<hostRect.right&&pdfRect.bottom>hostRect.top&&pdfRect.top<hostRect.bottom&&getComputedStyle(pdfElement).visibility!=='hidden'&&getComputedStyle(pdfElement).display!=='none';
      const pdf=selected?.kind==='pdf'&&selected.assetId&&pdfPageCount&&pdfPageInfo?.assetId===selected.assetId&&pdfVisible?{id:selected.id,assetId:selected.assetId,count:pdfPageCount}:undefined;
      const viewport={left:-v.x/v.zoom,top:-v.y/v.zoom,right:(host.clientWidth-v.x)/v.zoom,bottom:(host.clientHeight-v.y)/v.zoom};
      const stamp=JSON.stringify([membershipWrite.current.epoch,authUser.id,roleCapabilities,viewport,Array.from(visibleIds),pdf??null]);
      return {stamp,visibleIds,canTransform:canTransformBoardObject,pdf,viewport};
    };
    const clipboardContext=(native=nativeCoreContext()):ClipboardContext|undefined=>native?{scope:JSON.stringify([scope,membershipWrite.current.epoch,authUser.id,boardSummary.id,roleCapabilities]),items:itemsRef.current,selectedIds:agentSelectionRef.current,visibleIds:native.visibleIds,canEdit,isStudent,actorId:authUser.id,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),viewport:native.viewport,createId}:undefined;
    const assistantBackgroundContext=(native=nativeCoreContext()):BackgroundContext|undefined=>native&&!membershipWrite.current.reconciling?{state:assistantBackgroundState.current,stamp:JSON.stringify([native.stamp,personalBackgroundKey,rolePreview,isBoardOwner,canManageBoard,assistantBackgroundGeneration.current]),canEdit,canManageBoard:canManageBoard&&isBoardOwner&&rolePreview==='actual'}:undefined;
    const planPermissions=()=>JSON.stringify([roleCapabilities,canEdit,canChangeObjectLocks,isStudent,isBoardOwner]);
    const planLocalSettings=()=>JSON.stringify([agentInkSettingsRef.current,viewerToolRef.current]);
    const executePlan=async(prepared:BoardAgentReady,confirmed:boolean)=>{
      if(!current()||!canEdit||layoutEditing||gesture.current||editing||!validateBoardAgentBaseline(prepared,itemsRef.current,agentSelectionRef.current,confirmed)){
        respond("Состояние доски, выделение или права изменились. Подготовьте новый план; ничего не применено.");return;
      }
      if(prepared.nativeStamp&&nativeCoreContext()?.stamp!==prepared.nativeStamp){respond("Видимая область, PDF, права или редактор изменились. Подготовьте новый план; ничего не применено.");return;}
      if(prepared.clipboardToken){const ctx=clipboardContext();if(!ctx||assistantClipboard.current?.token!==prepared.clipboardToken||!validateBoardClipboardSlot(assistantClipboard.current,ctx,prepared.clipboardOrdinal)){assistantClipboard.current=null;respond("Буфер или исходные объекты изменились. Скопируйте заново; ничего не применено.");return;}}
      if(prepared.changed&&(saveBlocked||boardResumePendingRef.current)){
        respond("Доска пока не готова к изменению. План не применён.");return;
      }
      if(prepared.background){
        const proposed=prepared.background,ctx=assistantBackgroundContext();if(!ctx||!validateBoardBackgroundAction(proposed,ctx,confirmed)||!canChangeBoardBackground){respond("Фон, режим или права изменились. Подготовьте новый запрос; ничего не применено.");return;}
        if(!proposed.changed){respond(proposed.receipt);return;}
        const oldGeneration=assistantBackgroundGeneration.current,oldHistory=history.current,oldHistoryLength=oldHistory.length,oldPersonalHistory=personalHistory.current,oldPersonalLength=oldPersonalHistory.entries.length,oldCursor=index.current,oldPersonalCursor=oldPersonalHistory.cursor,oldSelection=JSON.stringify(agentSelectionRef.current),oldView=JSON.stringify(viewRef.current),oldTool=viewerToolRef.current;
        const oldDocumentBackground=JSON.stringify([snapshot.current?.background,snapshot.current?.backgroundShared]);
        // Metadata and personal view preferences use the native background
        // callback and its existing effect, never an item commit or sharing switch.
        updateBoardBackground(proposed.patch);
        let localConfirmed=false;
        for(let attempt=0;attempt<6&&current();attempt++){
          await new Promise<void>(resolve=>window.setTimeout(resolve,80));if(!current())return;
          const actual=assistantBackgroundState.current,expected=proposed.after,host=board.current,appearance=boardBackgroundAppearance(expected.shared?expected.common:expected.personal??expected.common),probe=document.createElement('div');probe.style.backgroundColor=appearance.backgroundColor;probe.style.backgroundImage=appearance.backgroundImage;
          const modelOk=assistantBackgroundGeneration.current===oldGeneration+1&&JSON.stringify(actual)===JSON.stringify(expected),domOk=!!host&&host.classList.contains('board-bg-'+(expected.shared?expected.common:expected.personal??expected.common).mode)&&host.style.backgroundColor===probe.style.backgroundColor&&host.querySelector<HTMLElement>('.board-background-pattern-layer')?.style.backgroundImage===probe.style.backgroundImage;
          const documentOk=verifyBoardAgentReadback(prepared,itemsRef.current)&&history.current===oldHistory&&history.current.length===oldHistoryLength&&personalHistory.current===oldPersonalHistory&&personalHistory.current.entries.length===oldPersonalLength&&index.current===oldCursor&&personalHistory.current.cursor===oldPersonalCursor&&JSON.stringify(agentSelectionRef.current)===oldSelection&&JSON.stringify(viewRef.current)===oldView&&viewerToolRef.current===oldTool;
          const metadataOk=proposed.scope==='shared'?JSON.stringify(snapshot.current?.background)===JSON.stringify(expected.common)&&snapshot.current?.backgroundShared===true:JSON.stringify([snapshot.current?.background,snapshot.current?.backgroundShared])===oldDocumentBackground;
          if(modelOk&&domOk&&documentOk&&metadataOk){localConfirmed=true;break;}
        }
        if(!localConfirmed){respond("Не удалось подтвердить точную смену фона локально. Проверьте доску; повторять автоматически не буду.");return;}
        if(proposed.scope==='shared'){respond("Общий фон изменён, отображение и локальный документ проверены. Передан штатному сохранению; серверное подтверждение отдельно.");return;}
        let persisted=false;try{persisted=realBoardUI&&JSON.stringify(JSON.parse(localStorage.getItem(personalBackgroundKey)??'null'))===JSON.stringify(proposed.after.personal);}catch{/* preference remains session-local */}
        respond("Личный фон изменён, отображение проверено. Общий документ не изменён."+(persisted?" Личная настройка сохранена в браузере.":" Постоянное сохранение в браузере не подтверждено."));return;
      }
      const rect=board.current?.getBoundingClientRect();
      let expectedView:View|undefined;
      if(prepared.camera){
        if(!rect||rect.width<=0||rect.height<=0){respond("Камера доски недоступна. План не применён.");return;}
        const camera=prepared.camera;
        if(camera==="reset")expectedView={x:0,y:0,zoom:1};
        else if(camera==="pan"){
          const before=viewRef.current,params=prepared.cameraParameters;
          if(!params||!Number.isFinite(params.dx)||!Number.isFinite(params.dy)){respond("Некорректное смещение камеры. План не применён.");return;}
          expectedView={...before,x:before.x+params.dx!,y:before.y+params.dy!};
        }else if(camera==="zoom-in"||camera==="zoom-out"||camera==="zoom-exact"){
          const before=viewRef.current,p={x:rect.width/2,y:rect.height/2};
          const exact=prepared.cameraParameters?.zoom;
          if(camera==="zoom-exact"&&(!Number.isFinite(exact)||exact!<.1||exact!>8)){respond("Некорректный масштаб камеры. План не применён.");return;}
          const zoom=camera==="zoom-exact"?exact!:Math.max(.1,Math.min(8,before.zoom*(camera==="zoom-in"?1.25:.8)));
          expectedView={zoom,x:p.x-(p.x-before.x)/before.zoom*zoom,y:p.y-(p.y-before.y)/before.zoom*zoom};
        }else{
          const visible=assistantContextItems(prepared.nextItems,true);
          const targets=camera==="fit-selected"?visible.filter(item=>prepared.selectedIds.includes(item.id)):visible;
          const fitted=viewForBounds(boardItemBounds(targets),110);
          if(!fitted){respond("Не удалось определить область камеры. План не применён.");return;}
          expectedView=fitted;
        }
      }
      // All edits were staged without modifying the board. The ordinary commit
      // is the final authoritative write gate; never bypass it or partially retry.
      // Ordinary eraser registers removed permanent ink IDs before display to
      // prevent the committed remote projection from resurrecting cut strokes.
      // Do the same only for the sealed native eraser transition, and undo the
      // newly registered intent if the ordinary commit rejects it.
      const registeredEraseIds:string[]=[];
      if(prepared.nativeErase)for(const id of prepared.removedIds){const item=itemsRef.current.find(i=>i.id===id);if(item&&isInkItem(item)&&!localInkDeletes.current.has(id)){localInkDeletes.current.add(id);registeredEraseIds.push(id);}}
      if(prepared.changed&&!commit(prepared.nextItems,{immediatePaint:true,nativeEraseOrder:prepared.nativeErase})){
        for(const id of registeredEraseIds)localInkDeletes.current.delete(id);
        if(prepared.clipboardToken)assistantClipboard.current=null;
        respond("Редактор отклонил изменение. План не выполнен; проверьте права и синхронизацию.");return;
      }
      if(!verifyBoardAgentReadback(prepared,itemsRef.current)){
        if(prepared.clipboardToken)assistantClipboard.current=null;
        respond("Не удалось подтвердить точный результат по локальной модели. Проверьте доску; повтор автоматически не выполняется.");return;
      }
      const expectedTool=prepared.tool??((prepared.changed||!prepared.settings?.length)&&prepared.selectedIds.length?"select":undefined);
      let expectedInk=agentInkSettingsRef.current.inkPreferences,expectedEraser=agentInkSettingsRef.current.eraserSize;
      for(const setting of prepared.settings??[]){
        if(setting.tool==="eraser"){if(setting.size!==undefined)expectedEraser=setting.size;}
        else expectedInk=withInkSetting(expectedInk,setting.tool,{...(setting.color===undefined?{}:{color:setting.color}),...(setting.size===undefined?{}:{size:setting.size})});
      }
      if(prepared.settings?.length){setInkPreferences(expectedInk);setEraserSize(expectedEraser);}
      setSelected(prepared.selectedIds);
      if(expectedTool){if(expectedTool==="eraser")setSpace(false);setTool(expectedTool);}
      if(expectedView)setView(expectedView);
      // Verify actual rendered local selection/tool/camera, separately from the
      // synchronous shared document model. A pending server save is not success.
      await new Promise<void>(resolve=>window.setTimeout(resolve,100));
      if(!current())return;
      const selectionOk=JSON.stringify(agentSelectionRef.current)===JSON.stringify(prepared.selectedIds);
      const toolOk=!expectedTool||viewerToolRef.current===expectedTool;
      const cameraOk=!expectedView||["x","y","zoom"].every(key=>Math.abs(viewRef.current[key as keyof View]-expectedView![key as keyof View])<.001);
      const documentOk=verifyBoardAgentReadback(prepared,itemsRef.current);
      const richTextOk=(()=>{if(!prepared.richText)return true;const id=prepared.selectedIds.length===1?prepared.selectedIds[0]:undefined,expected=prepared.nextItems.find(item=>item.id===id);if(!id||expected?.kind!=='text')return false;
        const node=board.current?.querySelector<HTMLElement>(`[data-object="${CSS.escape(id)}"] .text-display`);if(!node||!node.classList.contains('text-list-'+(expected.textList??'none'))||node.style.textDecoration!==(expected.textDecoration??'none')||Number(node.style.lineHeight)!==(expected.lineHeight??1.45))return false;
        const markers=Array.from(node.querySelectorAll('.text-list-marker')).map(marker=>marker.textContent),wanted=expected.text&&(expected.textList==='bullet'||expected.textList==='number')?expected.text.split('\n').map((_,i)=>expected.textList==='bullet'?'•':`${i+1}.`):[];return JSON.stringify(markers)===JSON.stringify(wanted);
      })();
      const settingsOk=!prepared.settings?.length||(JSON.stringify(agentInkSettingsRef.current.inkPreferences)===JSON.stringify(expectedInk)&&agentInkSettingsRef.current.eraserSize===expectedEraser);
      if(!selectionOk||!toolOk||!cameraOk||!documentOk||!richTextOk||!settingsOk){if(prepared.clipboardToken)assistantClipboard.current=null;respond("Часть локального результата не подтверждена. Проверьте доску; повторять план автоматически не буду.");return;}
      if(prepared.clipboardToken&&!advanceBoardClipboard(assistantClipboard.current,prepared.clipboardToken,prepared.clipboardOrdinal!)){assistantClipboard.current=null;respond("Вставка локально видна, но состояние буфера не подтверждено. Повторять автоматически не буду.");return;}
      respond(`План выполнен. Локальный результат проверен.\n${prepared.receipt.join("\n")}${prepared.changed?"\nИзменения переданы штатному сохранению; серверное подтверждение отдельно.":"\nДокумент не изменялся."}`);
    };
    try{
      const experimentAllowed=(subject="Физика")=>current()&&canEdit&&!isStudent&&roleCapabilities.canUseTeacherTools&&canUseBoardCreationTool("graph",roleCapabilities)&&!demoMode&&lectrisBoardOrganization.subject===subject&&!layoutEditing&&!presentation&&!gesture.current&&!eraserSession.current&&!editing&&!saveBlocked&&!boardResumePendingRef.current&&!agentEditorEvidence.current.length&&!boardAiDraft&&!pendingMathItem&&!pendingStudyItem&&!studyOpen&&!linkMediaOpen;
      const visibleCondition=(id:string,index?:number)=>{
        const durable=itemsRef.current.find(item=>item.id===id);
        const shown=renderedObjectResponseTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,id);
        if(!durable||!shown||JSON.stringify(durable)!==JSON.stringify(shown))return undefined;
        return index!==undefined?numberedLabCondition(durable,index):["text","sticky"].includes(durable.kind)&&typeof durable.text==="string"?durable.text:undefined;
      };
      if(/^(?:выполни|подтверди)\s+план[.!]?$/iu.test(prompt)){
        const experiment=pendingExperiment.current;pendingExperiment.current=null;
        if(experiment){
          if(!experimentAllowed(experiment.subject??"Физика")||(experiment.extraItem&&!canUseBoardCreationTool("checklist",roleCapabilities))||experiment.scope!==scope||experiment.epoch!==membershipWrite.current.epoch||Date.now()>experiment.expires||
            experiment.baseline!==JSON.stringify(itemsRef.current)||experiment.selection!==JSON.stringify(agentSelectionRef.current)||experiment.view!==JSON.stringify(viewRef.current)||
            experiment.source&&visibleCondition(experiment.source.id,experiment.source.index)!==experiment.source.text||
            experiment.imageFence&&!experiment.imageFence()||
            itemsRef.current.some(item=>item.id===experiment.item.id||item.id===experiment.extraItem?.id)){
            respond("Условия, доска или права изменились. Подготовьте опыт заново; ничего не добавлено.");return;
          }
          const expected=stampNewBoardItemAuthors(itemsRef.current,[experiment.item,...(experiment.extraItem?[experiment.extraItem]:[])],authUser.id);
          if(!commit([...itemsRef.current,...expected],{immediatePaint:true})||!expected.every(value=>acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===value.id),value))){
            respond("Не удалось подтвердить добавление модели локально. Проверьте доску.");return;
          }
          setTool("select");setSelected([expected[0].id]);
          if(experiment.subject==="Химия")fitToBounds(visualBoundsOf(expected));
          respond((experiment.subject==="Химия"?"Пустой виртуальный стол и список реагентов добавлены и проверены локально. Серверное сохранение отдельно.":"Модель добавлена на доску и проверена локально. Серверное сохранение отдельно.")+"\n"+experiment.preview.join("\n"));return;
        }
        const response=pendingObjectResponse.current;pendingObjectResponse.current=null;
        const pending=pendingBoardAgentPlan.current;pendingBoardAgentPlan.current=null;aiTutorDialogue.current=null;
        if(response){if(response.scope!==scope||Date.now()>response.expires){respond("План устарел. Повторите команду; ничего не изменено.");return;}executeResponse(response.prepared,true);return;}
        if(!pending){respond("Нет подготовленного плана. Сначала опишите действия.");return;}
        if(pending.scope!==scope||pending.permissions!==planPermissions()||pending.view!==JSON.stringify(viewRef.current)||pending.localSettings!==planLocalSettings()||Date.now()>pending.expires){respond("План устарел или изменились права, вид доски либо настройки инструмента. Подготовьте новый план; ничего не изменено.");return;}
        await executePlan(pending.prepared,true);return;
      }
      if(/^(?:отмени|отменить)\s+план[.!]?$/iu.test(prompt)){
        const hadPlan=!!pendingBoardAgentPlan.current||!!pendingObjectResponse.current||!!pendingExperiment.current;pendingBoardAgentPlan.current=null;pendingObjectResponse.current=null;pendingExperiment.current=null;aiTutorDialogue.current=null;
        respond(hadPlan?"План отменён. Ничего не изменено.":"Нет подготовленного плана.");return;
      }
      // A new unrelated request invalidates an older prepared plan.
      pendingBoardAgentPlan.current=null;pendingObjectResponse.current=null;pendingExperiment.current=null;
      const selectionRequest=parseBoardSelectionRequest(prompt);
      if(selectionRequest){
        if(selectionRequest.kind==='clarify'){respond(selectionRequest.message);return;}
        const native=nativeCoreContext(),host=board.current;
        if(!native||!host||!toolAllowedForRole('select')||!boardViewportSize.width||!boardViewportSize.height){respond("Видимая доска пока недоступна.");return;}
        // Ordinary objects are actually mounted; batched ink uses the same
        // current render entries and viewport instead of a fictional DOM node.
        const hostRect=host.getBoundingClientRect(),renderedIds=new Set<string>();
        for(const node of host.querySelectorAll<HTMLElement>('[data-object]')){const r=node.getBoundingClientRect(),id=node.dataset.object;if(id&&r.width>0&&r.height>0&&r.right>hostRect.left&&r.left<hostRect.right&&r.bottom>hostRect.top&&r.top<hostRect.bottom&&getComputedStyle(node).visibility!=='hidden'&&getComputedStyle(node).display!=='none')renderedIds.add(id);}
        for(const layer of renderEntries)if(layer.kind==='ink')for(const stroke of layer.strokes)renderedIds.add(stroke.id);
        // The native core stamp includes selected PDF metadata; selection is
        // the intended effect here, so compare only its invariant context.
        const selectionStamp=(value:NativeCoreContext|undefined)=>value?JSON.stringify(JSON.parse(value.stamp).slice(0,5)):null;
        const contextStamp=selectionStamp(native);
        const displayUnchanged=()=>selectionDisplayEvidence.current.committedDisplayItems===committedDisplayItems&&Object.keys(selectionDisplayEvidence.current.remoteLiveItems).length===0&&Object.keys(selectionDisplayEvidence.current.remoteObjectPoses).length===0;
        const before=JSON.stringify(itemsRef.current),beforeSelection=JSON.stringify(agentSelectionRef.current),oldHistory=history.current,oldLength=oldHistory.length,oldIndex=index.current,oldPersonal=personalHistory.current,oldPersonalLength=oldPersonal.entries.length,oldPersonalCursor=oldPersonal.cursor;
        const prepared=prepareBoardSelection(selectionRequest.request,itemsRef.current,agentSelectionRef.current,{native,renderedIds,canSelect:true});
        if(typeof prepared==='string'){respond(prepared);return;}
        if(!current()||!displayUnchanged()||selectionStamp(nativeCoreContext())!==contextStamp||JSON.stringify(itemsRef.current)!==before||JSON.stringify(agentSelectionRef.current)!==beforeSelection){respond("Видимая область или выделение изменились; повторите запрос.");return;}
        if(prepared.describe){respond(prepared.receipt);return;}
        setSpace(false);setTool("select");setSelected(prepared.selectedIds);
        await new Promise<void>(resolve=>window.setTimeout(resolve,100));if(!current())return;
        if(!displayUnchanged()||selectionStamp(nativeCoreContext())!==contextStamp||JSON.stringify(itemsRef.current)!==before||JSON.stringify(agentSelectionRef.current)!==JSON.stringify(prepared.selectedIds)||viewerToolRef.current!=='select'||history.current!==oldHistory||history.current.length!==oldLength||index.current!==oldIndex||personalHistory.current!==oldPersonal||personalHistory.current.entries.length!==oldPersonalLength||personalHistory.current.cursor!==oldPersonalCursor){respond("Точное локальное выделение не подтверждено. Проверьте доску; повторять автоматически не буду.");return;}
        respond(prepared.receipt+" Выделение проверено локально; документ и история изменений не изменялись.");return;
      }
      const styleRequest=parseBoardStyleBackgroundRequest(prompt);
      if(styleRequest){
        if(styleRequest.kind==='clarify'){respond(styleRequest.message);return;}
        const nativeCore=nativeCoreContext(),rect=board.current?.getBoundingClientRect();if(!nativeCore||!rect){respond("Видимая доска или редактор пока недоступны. Ничего не изменено.");return;}
        const prepared=prepareBoardAgentPlan({actions:[styleRequest.action],summary:[prompt],needsConfirmation:false},{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,nativeCore,background:assistantBackgroundContext(nativeCore)});
        if(prepared.status==='blocked'){respond(prepared.message);return;}
        if(prepared.needsConfirmation){pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;}
        await executePlan(prepared,false);return;
      }
      const frameRequest=parseBoardFrameRequest(prompt);
      if(frameRequest){
        if(frameRequest.kind==='clarify'){respond(frameRequest.message);return;}
        const nativeCore=nativeCoreContext(),rect=board.current?.getBoundingClientRect();if(!nativeCore||!rect){respond("Видимая доска или редактор пока недоступны. Ничего не изменено.");return;}
        const prepared=prepareBoardAgentPlan({actions:[frameRequest.action],summary:[prompt],needsConfirmation:false},{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,nativeCore});
        if(prepared.status==='blocked'){respond(prepared.message);return;}
        if(prepared.needsConfirmation){pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;}
        await executePlan(prepared,false);return;
      }
      const boundRequest=parseBoardBoundConnectorRequest(prompt);
      if(boundRequest){
        if(boundRequest.kind==='clarify'){respond(boundRequest.message);return;}
        const nativeCore=nativeCoreContext(),rect=board.current?.getBoundingClientRect();if(!nativeCore||!rect){respond("Видимая доска или редактор пока недоступны. Ничего не изменено.");return;}
        const prepared=prepareBoardAgentPlan({actions:[boundRequest.action],summary:[prompt],needsConfirmation:true},{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,nativeCore});
        if(prepared.status==='blocked'){respond(prepared.message);return;}
        pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;
      }
      const clipboardRequest=parseBoardClipboardRequest(prompt);
      if(clipboardRequest){
        if(clipboardRequest==='clear'){assistantClipboard.current=null;respond("Буфер доски очищен. Документ не изменялся.");return;}
        if(clipboardRequest==='clarify'){assistantClipboard.current=null;respond("Используйте отдельную команду: «Скопируй выделенное в буфер доски», «Вставь из буфера доски» или «Очисти буфер доски». Ничего не изменено.");return;}
        const nativeCore=nativeCoreContext(),ctx=clipboardContext(nativeCore),rect=board.current?.getBoundingClientRect();
        if(clipboardRequest==='copy'){
          assistantClipboard.current=null;if(!ctx){respond("Выделение или редактор сейчас недоступны. Буфер пуст.");return;}
          const slot=copyBoardClipboard(ctx);if(typeof slot==='string'){respond(slot+" Буфер пуст.");return;}
          assistantClipboard.current=slot;respond(`Скопировано в приватный буфер этой доски: ${slot.count} объектов. Документ не изменялся.`);return;
        }
        if(!ctx||!nativeCore||!rect){respond("Буфер или редактор сейчас недоступны. Ничего не изменено.");return;}
        const prepared=prepareBoardAgentPlan({actions:[{kind:'clipboard-paste'}],summary:[prompt],needsConfirmation:true},{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,nativeCore,clipboard:{slot:assistantClipboard.current,context:ctx}});
        if(prepared.status==='blocked'){respond(prepared.message);return;}
        pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;
      }
      const nativeRequest=parseBoardNativeCoreRequest(prompt);
      if(nativeRequest){
        if(nativeRequest.kind==='clarify'){respond(nativeRequest.message);return;}
        const nativeCore=nativeCoreContext(),rect=board.current?.getBoundingClientRect();if(!nativeCore||!rect){respond("Видимая доска или редактор пока недоступны. Ничего не изменено.");return;}
        const plan={actions:[nativeRequest.action],summary:[prompt],needsConfirmation:nativeRequest.action.kind==='erase-path'||nativeRequest.action.mode==='duplicate-next'};
        const prepared=prepareBoardAgentPlan(plan,{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,inkPreferences:agentInkSettingsRef.current.inkPreferences,nativeCore});
        if(prepared.status==='blocked'){respond(prepared.message);return;}
        if(prepared.needsConfirmation){pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;}
        await executePlan(prepared,false);return;
      }
      const labRequest=parseLabPreparationRequest(prompt);
      if(labRequest){
        aiTutorDialogue.current=null;
        if(labRequest.kind==="clarify"){respond("Выберите видимый список или предметную доску с заданием и укажите точный номер.");return;}
        if(!experimentAllowed("Химия")||!canUseBoardCreationTool("checklist",roleCapabilities)){respond("Подготовка виртуального стола доступна преподавателю на доске предмета «Химия». Ничего не изменено.");return;}
        const id=agentSelectionRef.current.length===1?agentSelectionRef.current[0]:undefined;
        const condition=id?visibleCondition(id,labRequest.index):undefined;
        if(!id||condition===undefined){respond("Выберите один видимый список заданий, химическую предметную доску или текст с явной нумерацией. Не использую ключи, скрытые записи и изображения.");return;}
        const rect=board.current?.getBoundingClientRect();
        if(!rect){respond("Доска ещё недоступна.");return;}
        const made=buildLabPreparation(condition,labRequest.index,world({x:rect.width/2,y:rect.height/2}),createId);
        if(!made){respond("Не распознана поддерживаемая безопасная учебная реакция. Автоматически не выбираю вещества или дозировки; ничего не добавлено.");return;}
        let items:Item[];
        try{items=parseDocument(JSON.stringify({version:1,title:"Виртуальный опыт",view:{x:0,y:0,zoom:1},items:made.items})).items;}
        catch{respond("Модель не прошла проверку документа.");return;}
        if(items.length!==2||new Set(items.map(item=>item.id)).size!==2){respond("Не удалось подготовить модель.");return;}
        pendingExperiment.current={item:items[0],extraItem:items[1],subject:"Химия",preview:made.preview,scope,epoch:membershipWrite.current.epoch,baseline:JSON.stringify(itemsRef.current),selection:JSON.stringify(agentSelectionRef.current),view:JSON.stringify(viewRef.current),source:{id,text:condition,index:labRequest.index},expires:Date.now()+120000};
        respond("План подготовлен. Ещё ничего не изменено.\n"+made.preview.join("\n")+"\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.");return;
      }
      const experimentRequest=parseExperimentRequest(prompt);
      if(experimentRequest){
        aiTutorDialogue.current=null;
        if(experimentRequest.kind==="clarify"){respond("Укажите условие после «Смоделируй опыт:» или выберите видимый текст. "+experimentExamples);return;}
        if(!experimentAllowed()){respond("Создание модели доступно преподавателю на доске предмета «Физика» без открытых редакторов. Ничего не изменено.");return;}
        const id=experimentRequest.kind==="selected"&&agentSelectionRef.current.length===1?agentSelectionRef.current[0]:undefined;
        const condition=experimentRequest.kind==="direct"?experimentRequest.condition:id?visibleCondition(id):undefined;
        if(condition===undefined){respond("Выберите один видимый текст или стикер с условием. Изображения пока не распознаются.");return;}
        const parsed=parseExperimentCondition(condition);
        if(!parsed.ok){respond(parsed.message);return;}
        const rect=board.current?.getBoundingClientRect();
        if(!rect){respond("Доска ещё недоступна.");return;}
        const center=world({x:rect.width/2,y:rect.height/2});
        const made=buildExperiment(parsed.experiment,center,createId);
        if(!made){respond("Не удалось построить проверяемую учебную модель.");return;}
        let item:Item;
        try{item=parseDocument(JSON.stringify({version:1,title:"Опыт",view:{x:0,y:0,zoom:1},items:[made.item]})).items[0];}
        catch{respond("Модель не прошла проверку документа.");return;}
        pendingExperiment.current={item,preview:made.preview,scope,epoch:membershipWrite.current.epoch,baseline:JSON.stringify(itemsRef.current),selection:JSON.stringify(agentSelectionRef.current),view:JSON.stringify(viewRef.current),...(id?{source:{id,text:condition}}:{}),expires:Date.now()+120000};
        respond("План подготовлен. Ещё ничего не изменено.\n"+made.preview.join("\n")+"\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.");return;
      }
      const responseRequest=parseObjectResponseRequest(prompt);
      if(responseRequest){
        aiTutorDialogue.current=null;
        if(responseRequest.kind==="clarify"){respond(responseRequest.message);return;}
        const context=responseContext(),intent=resolveObjectResponseRequest(responseRequest,context.renderedItem);
        if(!intent){respond("Выберите один видимый учебный объект и укажите точный номер пункта или однозначную метку точки.");return;}
        const prepared=prepareObjectResponse(intent,context);
        if(prepared.status==="blocked"){respond(prepared.message);return;}
        if(prepared.needsConfirmation&&prepared.changed){
          pendingObjectResponse.current={prepared,scope,expires:Date.now()+120000};
          // Never put answer keys, worksheet definitions, or private staged
          // document snapshots into the user's prompt/receipt.
          const detail=intent.kind==="quiz-reset"?"Сбросить выбранный ответ мини-теста.":intent.kind==="quiz-reveal"?"Показать ответ на доске.":"Открыть шторку или уменьшить её непрозрачность.";
          respond(`План подготовлен. Ещё ничего не изменено.\n${detail}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;
        }
        if(!prepared.changed){respond("Ничего не изменено: выбранный объект уже находится в указанном состоянии.");return;}
        executeResponse(prepared,false);return;
      }
      const entryRequest=parseBoardEditorEntry(prompt);
      if(entryRequest){
        if(entryRequest.kind==="clarify"){respond(entryRequest.message);return;}
        aiTutorDialogue.current=null;
        if(!current()||layoutEditing||presentation||gesture.current||eraserSession.current||saveBlocked||boardResumePendingRef.current||agentEditorEvidence.current.length||linkMediaOpen||pendingMathItem||pendingStudyItem||subjectBoardSolution||studyOpen||boardAiDraft||tableSaveInFlight.current||checklistSaving.current){respond("Сначала завершите открытый редактор, черновик или текущее действие. Ничего не открыто.");return;}
        if(!canInvokeBoardEditorEntry(entryRequest,{canEdit,canUseTeacherTools:roleCapabilities.canUseTeacherTools,isStudent,demoMode})){respond("Открытие редактора через помощника доступно преподавателю; используйте разрешённые обычные учебные действия.");return;}
        if(entryRequest.kind==="instrument"){
          const rect=board.current?.getBoundingClientRect(),placement=rect&&sharedInstrumentPlacement(entryRequest.instrument,viewRef.current,rect,itemsRef.current.filter(item=>item.kind==="instrument").length);
          if(!placement||!canUseBoardCreationTool("instrument",roleCapabilities)){respond("Измерительный инструмент недоступен.");return;}
          const item=addSharedInstrument(entryRequest.instrument,placement.point,placement.scale);
          respond(item?"Измерительный инструмент добавлен на доску локально через штатную панель. Серверное сохранение отдельно.":"Не удалось подтвердить добавление измерительного инструмента.");return;
        }
        if(!canUseMathSubjects||!roleCapabilities.canUseTeacherTools||isStudent){respond("Открытие редактора через помощника доступно преподавателю; используйте разрешённые обычные учебные действия.");return;}
        let outcome:SubjectEntryOutcome;
        if(entryRequest.kind==="subject"){
          const id=resolveSubjectEditorTool(entryRequest.name,lectrisBoardOrganization.subject,realBoardUI);
          if(!id){respond("Такого инструмента нет в панели текущего предмета. Предмет и доска не изменены.");return;}
          outcome=chooseSubjectTool(id,true);
        }else{
          const target=resolveSelectedEditorTarget(entryRequest,itemsRef.current,new Set(assistantContextItems(itemsRef.current,true).map(item=>item.id)),agentSelectionRef.current,lectrisBoardOrganization.subject,realBoardUI);
          if(!target||remoteEditorFor(target.item.id)){respond("Выберите один доступный, видимый незаблокированный объект текущего предмета. Для предметной доски укажите номер существующего задания или уравнения.");return;}
          const item=target.item;
          if(entryRequest.kind==="entry"){
            const token=target.mode&&target.entryId&&openSubjectBoardEntry(item,target.mode,target.entryId);
            outcome=token?{kind:"opened",token:`${item.id}:${token}`,notice:"Открыт редактор существующей записи. Содержание не изменено."}:{kind:"blocked",notice:"Эта запись больше недоступна."};
          }else{
            switch(item.kind){
              case "text":case "frame":startEdit(item);break;
              case "formula":openFormulaEditor(item);break;
              case "graph":openGraphEditor(item);break;
              case "fraction":openFractionEditor(item);break;
              case "table":openTableEditor(item);break;
              case "checklist":openChecklistEditor(item);break;
              case "quiz":openQuizEditor(item);break;
              case "flashcard":openFlashcardEditor(item);break;
              case "linkmedia":openLinkMediaEditor(item);break;
              case "image":if(canCropImage(item))setImageCropEditorId(item.id);break;
            }
            outcome={kind:"opened",token:item.id,notice:"Открыт штатный редактор выбранного объекта. Содержание не изменено."};
          }
        }
        if(outcome.kind==="blocked"){respond(outcome.notice);return;}
        if(outcome.kind==="created"){respond(itemsRef.current.some(item=>item.id===outcome.itemId)?outcome.notice:"Добавление не подтверждено локальной моделью; проверьте доску.");return;}
        // Observe actual React editor state and yield focus only to the editor
        // that really opened. No server save or edit is claimed here.
        const nativeEditorReady=()=>agentEditorEvidence.current.includes(outcome.token)&&!!document.querySelector(
          ".graph-editor-modal,.formula-editor-modal,.table-editor-modal,.checklist-editor-modal,.quiz-editor-modal,.flashcard-editor-modal,.lektrus-fraction-dialog,.lektrus-data-chart-dialog,.lektrus-school-editor,.lektrus-circuit-editor,.lektrus-periodic-dialog,.lektrus-science-editor,.lektrus-mechanics-editor,.lektrus-optics-editor,.lektrus-motion-editor,.lektrus-chem-equation-editor,.lektrus-organic-panel,.lektrus-subject-task-editor,.link-media-dialog,.inline-image-crop,.board-object .text-editor"
        );
        for(let attempt=0;attempt<100&&!nativeEditorReady()&&current();attempt++)await new Promise<void>(resolve=>window.setTimeout(resolve,50));
        if(!current())return;
        if(!nativeEditorReady()){respond("Не удалось подтвердить открытие редактора. Проверьте доску; повтор автоматически не выполняется.");return;}
        respond(outcome.notice);setNotice(outcome.notice);setBoardAiOpen(false);return;
      }
      const command=parseBoardAssistantCommand(prompt);
      const assistantItems=assistantContextItems(itemsRef.current,isStudent);
      // Educational dialogue is read-only and receives no hidden answer keys.
      // A non-tutor command ends the preceding solution's follow-up scope.
      // Tutoring uses the most conservative visible projection even for teachers;
      // the general object command path retains its existing role semantics.
      const tutor=resolveBoardTutorTurn(prompt,command,assistantContextItems(itemsRef.current,true),selected,aiTutorDialogue.current);
      if(current())aiTutorDialogue.current=tutor?.next??null;
      if(tutor){respond(tutor.text);return;}
      const agentPlan=parseBoardAgentPlan(prompt);
      if(agentPlan?.kind==="clarify"){respond(agentPlan.message);return;}
      if(agentPlan?.kind==="plan"){
        const rect=board.current?.getBoundingClientRect();
        if(!current()||gesture.current||editing||!rect){respond("Завершите активное действие на доске и повторите запрос.");return;}
        const plan={...agentPlan.plan,needsConfirmation:agentPlan.plan.needsConfirmation||agentPlan.plan.actions.length>1};
        const prepared=prepareBoardAgentPlan(plan,{items:itemsRef.current,visibleItems:items=>assistantContextItems(items,true),selectedIds:agentSelectionRef.current,center:world({x:rect.width/2,y:rect.height/2}),createId,canEdit,isStudent,canChangeObjectLocks,actorId:authUser.id,isBoardOwner,canCreateKind:kind=>canUseBoardCreationTool(kind,roleCapabilities),canUseTool:toolAllowedForRole,inkPreferences:agentInkSettingsRef.current.inkPreferences,nativeCore:plan.actions.some(action=>action.kind==='position'||action.kind==='board-command'&&action.command.kind==='move')?nativeCoreContext():undefined});
        if(prepared.status==="blocked"){respond(prepared.message);return;}
        if(prepared.needsConfirmation){
          pendingBoardAgentPlan.current={prepared,scope,permissions:planPermissions(),view:JSON.stringify(viewRef.current),localSettings:planLocalSettings(),expires:Date.now()+120000};
          respond(`План подготовлен. Ещё ничего не изменено.\n${prepared.receipt.join("\n")}${prepared.removedIds.length?`\nБудет удалено объектов: ${prepared.removedIds.length}.`:""}\nПодтвердите «Выполни план» или «Отмени план»; срок 2 минуты.`);return;
        }
        await executePlan(prepared,false);return;
      }
      if(command.kind==="unknown"&&command.reason){respond(command.reason);return;}
      if(isStudent&&(command.kind==="show"||command.kind==="hide"||command.kind==="lock"||command.kind==="unlock")){
        respond("Управление скрытием и блокировкой объектов доступно преподавателю.");return;
      }
      if(command.kind==="help"){
        respond("Я могу искать и анализировать элементы и историю; создавать все основные типы объектов; загружать изображения и PDF; редактировать найденные элементы: переименовывать, двигать, менять размер, поворачивать, блокировать, скрывать, копировать, удалять с подтверждением, менять порядок слоёв, группировать, выравнивать и распределять. Также можно отменять и повторять действия и готовить задания. Новые команды: «выдели все объекты», «сними выделение», «выбери карандаш», «приблизь доску», «перемести выделенное вправо». Можно выбрать любой доступный инструмент панели командой «выбери инструмент …»; выбор Фото/PDF или Видео сам по себе ничего не загружает. Точные действия: «установи масштаб доски 150%», «нарисуй круг с центром (100; 200) радиусом 40», «покрась выделенное в красный цвет». Координаты относятся к самой доске, размеры — к габаритам объекта (у круга — диаметр габарита), а не математической системе координат. Предметный редактор можно открыть командой «открой предметный инструмент Координатная плоскость» на доске соответствующего предмета или «открой редактор выделенного». Это открытие редактора, а не автоматическое заполнение. Отдельные учебные действия: «отметь пункт 2», «выбери вариант 2», «покажи обратную сторону карточки», «открой шторку», «добавь точку (2; 3) на выделенной координатной плоскости». Сначала выделите нужный объект. Произвольные жесты ластиком, загрузка без выбора файла и нераспознанные действия не выполняются автоматически. Для составного запроса используйте «выполни по шагам: …; затем …», проверьте план и подтвердите. Учебные вопросы: «реши 2x + 3 = 11», «объясни правило -тся и -ться», «реши выделенное», «реши задание 2» (из выделенного списка), «поясни шаг 1», «подскажи задание 2», «мой ответ: 4». Я решаю только поддерживаемые виды задач локально. Примеры: «создай график функции: y = x^2 - 4x + 3», «найди формулу плотности», «поверни треугольник на 45° вправо», «сгруппируй выделенное», «выровняй выделенное по левому краю», «скрой старую схему», «покажи скрытую схему», «перемести формулу на передний план», «добавь изображение», «создай дробь: 3/4».");
      }else if(command.kind==="analyze"){
        respond(summarizeBoard(assistantItems));
      }else if(command.kind==="find"){
        const matches=findBoardItems(assistantItems,command.query);
        if(!matches.length)respond(`Не нашёл «${command.query}». Попробуйте другое слово или часть фразы.`);
        else{
          setSelected(matches.map(item=>item.id));
          fitToBounds(boardItemBounds(matches),110);
          const descriptions=matches.slice(0,8).map(item=>`${item.kind}: ${(item.text||item.name||item.checklistItems?.[0]||"без подписи").split(/\r?\n/)[0].slice(0,90)}`);
          respond(`Нашёл ${matches.length} ${russianCountWord(matches.length,"элемент","элемента","элементов")} и выделил на доске:\n${descriptions.join("\n")}${matches.length>8?"\n…": ""}`);
        }
      }else if(command.kind==="rotate"||command.kind==="reset-rotation"||command.kind==="layer"||command.kind==="lock"||command.kind==="unlock"||command.kind==="hide"||command.kind==="show"||command.kind==="group"||command.kind==="ungroup"||command.kind==="align"||command.kind==="distribute"||command.kind==="equalize"||command.kind==="rename"||command.kind==="duplicate"||command.kind==="resize"||command.kind==="move"||command.kind==="delete"){
        // Every mutation must pass through the typed planner and executor. A
        // failed parse must never fall back to fuzzy, partial object mutation.
        respond("Не удалось определить точное действие и цель. Выделите нужные объекты и укажите «выделенное» или назовите один объект точно. Ничего не изменено.");
      }else if(command.kind==="history"){
        if(remoteEnabled){
          try{respond(summarizeBoardActivity(await listBoardActivity(boardSummary.id,40)))}
          catch{respond("Не удалось получить серверную историю изменений. Проверьте соединение или откройте историю доски вручную.")}
        }else{
          const stack=personalHistory.current;
          const last=usePersonalUndo?stack.entries[stack.cursor-1]:undefined;
          const localSteps=usePersonalUndo?stack.cursor:Math.max(0,history.current.length-1);
          const previous=usePersonalUndo?last?.before??[]:history.current[Math.max(0,index.current-1)]??[];
          const current=usePersonalUndo?last?.after??[]:history.current[index.current]??itemsRef.current;
          const previousById=new Map(previous.map(item=>[item.id,item]));
          const currentById=new Map(current.map(item=>[item.id,item]));
          const added=[...currentById.keys()].filter(id=>!previousById.has(id)).length;
          const removed=[...previousById.keys()].filter(id=>!currentById.has(id)).length;
          const changed=[...currentById].filter(([id,item])=>previousById.has(id)&&JSON.stringify(previousById.get(id))!==JSON.stringify(item)).length;
          respond(`Серверная история недоступна офлайн. В локальной истории отмены ${localSteps} шагов. Последний шаг: добавлено ${added}, изменено ${changed}, удалено ${removed}; сейчас на доске ${itemsRef.current.length} элементов.`);
        }
      }else if(command.kind==="undo"||command.kind==="redo"){
        if(!current()||layoutEditing||gesture.current||editing||saveBlocked||boardResumePendingRef.current){respond("Доска пока не готова к отмене/повтору. Ничего не изменено.");return;}
        const before=itemsRef.current;
        undo(command.kind==="undo"?-1:1);
        respond(itemsRef.current===before?"Доска не изменилась. Дальше в этом направлении действий нет или они недоступны.":command.kind==="undo"?"Последнее действие отменено.":"Действие повторено.");
      }else if(command.kind==="pick-media"){
        const input=mediaInput.current;
        if(!input)respond("Не удалось открыть выбор файла. Используйте кнопку загрузки фото или PDF на панели инструментов.");
        else{
          setTool("select");
          respond(command.mediaType==="image"?"Выберите изображение на устройстве — после выбора я добавлю его на доску.":"Выберите PDF на устройстве — после выбора я добавлю его на доску.");
          input.click();
        }
      }else if(command.kind==="create-comment"){
        respond("Инструмент комментариев удалён. Для заметок используйте текстовый объект.");
      }else if(command.kind==="create-sticky"||command.kind==="create-text"||command.kind==="create-checklist"||command.kind==="create-formula"||command.kind==="create-table"||command.kind==="create-chart"||command.kind==="create-quiz"||command.kind==="create-flashcard"||command.kind==="create-fraction"||command.kind==="create-linkmedia"||command.kind==="create-frame"||command.kind==="create-shape"||command.kind==="create-graph"||command.kind==="create-cover"||command.kind==="create-connector"||command.kind==="create-ink"){
        const rect=board.current?.getBoundingClientRect();
        if(!rect)throw new Error("Не удалось определить область доски");
        const center=world({x:rect.width/2,y:rect.height/2});
        const created=createBoardAssistantObject(command.kind==="create-sticky"?{kind:"create-text",text:command.text}:command,center,createId);
        if(!created)respond(command.kind==="create-chart"?"Не получилось разобрать данные диаграммы. Запишите пары через точку с запятой: «создай столбчатую диаграмму Продажи: Январь | 12; Февраль | 18».":command.kind==="create-quiz"?"Не получилось собрать викторину. Укажите вопрос, от двух до шести вариантов и правильный ответ, например: «создай викторину: Сколько будет 2 + 2?; 3; 4; ответ: 2».":command.kind==="create-flashcard"?"Укажите обе стороны карточки через вертикальную черту: «создай карточку для повторения: Вопрос | Ответ».":command.kind==="create-fraction"?"Укажите дробь с числителем не больше знаменателя, например: «создай дробь: 3/4».":command.kind==="create-linkmedia"?"Нужна корректная ссылка http/https. Например: «добавь видео: Название | https://example.com/урок».":"Напишите содержание нового объекта после двоеточия. Например: «создай заметку: повторить урок».");
        else{
          if(!canUseBoardCreationTool(created.kind,roleCapabilities)){respond("Создание этого типа объектов доступно преподавателю.");return;}
          if(created.kind==="frame")created.presentationOrder=Math.max(-1,...itemsRef.current.filter(item=>item.kind==="frame").map((item,indexValue)=>item.presentationOrder??indexValue))+1;
          applyItems([...itemsRef.current,created]);setSelected([created.id]);setTool("select");
          respond(`Создал ${created.graphFigureId==="lektrus-chart"?"диаграмму":created.kind==="sticky"?"заметку":created.kind==="shape"?"фигуру":created.kind==="checklist"?"список":created.kind==="formula"?"формулу":created.kind==="table"?"таблицу":created.kind==="quiz"?"викторину":created.kind==="flashcard"?"карточку для повторения":created.kind==="comment"?"комментарий":created.kind==="fraction"?"дробную модель":created.kind==="linkmedia"?"медиа-ссылку":created.kind==="frame"?"фрейм":created.kind==="graph"?"график функции":created.kind==="instrument"?"измерительный инструмент":created.kind==="cover"?"шторку":created.kind==="connector"?"стрелку":created.kind==="pen"?"линию карандашом":created.kind==="marker"?"линию маркером":"текстовый объект"} и выделил его.`);
        }
      }else if(isCurriculumCreationRequest(prompt)){
        if(!canCreateAssignments){respond("Генерировать учебные материалы может только преподаватель с правом создавать задания.");return;}
        const draft=await prepareAiMaterial(prompt,true);
        if(draft&&current())respond(`Подготовил черновик по теме «${draft.request.topic}» (${draft.subject}) · ${draft.items.length}. Проверьте вопросы и ключ, затем добавьте материал на доску.`);
      }else{
        respond("Пока не распознал запрос. Напишите «помощь», чтобы увидеть примеры команд. Я работаю локально и выполняю поддерживаемые действия на доске без внешнего ИИ-сервиса.");
      }
    }catch(error){respond(error instanceof Error?error.message:"Не удалось выполнить команду")}
    finally{if(aiAssistantRun.current===run){aiAssistantInFlight.current=false;if(boardMounted.current)setBoardAssistantBusy(false);}}
  };

  const familyIdsFor = (item: Item): string[] =>
    item.groupId
      ? itemsRef.current.filter((candidate) => candidate.groupId === item.groupId).map((candidate) => candidate.id)
      : [item.id];

  useEffect(()=>{
    if(rollbackEditor||demoMode||layoutEditing||!boardRealtimeAwake)return;
    const onRequest=(request:AttachmentApprovalRequest)=>{
        if(isStudent){
          // A server snapshot restores pending uploads on a different device.
          if(request.durable&&request.studentId===authUser.id&&!attachmentExists(acknowledgedBoardData.current,request)&&!pendingAttachmentRef.current.has(request.requestId)){
            pendingAttachmentRef.current.set(request.requestId,request);
            updatePendingAttachments();
          }
          return;
        }
        const decided=attachmentDecisions.get(request.requestId);
        if(!request.durable&&decided&&decided.studentId===request.studentId){attachmentApprovalRef.current?.result(decided);return;}
        if((attachmentExists(acknowledgedBoardData.current,request))){rememberAttachmentDecision(request,true);return;}
        if(pendingApprovals.current.has(request.requestId))return;
        setAttachmentRequests(current=>current.some(x=>x.requestId===request.requestId)?current:[...current,request]);
        setNotice(`Новое вложение от ${request.studentName}`);
    };
    const onResult=(result:AttachmentApprovalResult)=>{
        if(!isStudent&&result.durable){
          cacheAttachmentDecision(result);
          pendingApprovals.current.delete(result.requestId);
          setAttachmentRequests(current=>current.filter(x=>x.requestId!==result.requestId));
          return;
        }
        if(result.studentId!==authUser.id)return;
        const wasPending=pendingAttachmentRef.current.has(result.requestId);
        cancelPendingAttachmentRequest(result.requestId);
        if(wasPending)setNotice(result.approved?`Преподаватель одобрил «${result.name}»`:`Преподаватель отклонил «${result.name}»`);
    };
    const channel=(connectAttachmentApprovalChannel(boardSummary.id,{userId:authUser.id,name:authUser.name},onRequest,onResult));
    attachmentApprovalRef.current=channel;
    if(acknowledgedBoardData.current)confirmAttachmentDecisions(acknowledgedBoardData.current);
    // Channel teardown after a long background interval must not discard
    // pending uploads. Resume their delivery as soon as this board wakes.
    const replayPending=(restart=false)=>{
      const now=Date.now();
      for(const request of pendingAttachmentRef.current.values()){
        if(restart||!pendingAttachmentStarted.current.has(request.requestId))pendingAttachmentStarted.current.set(request.requestId,now);
        if(now-(pendingAttachmentStarted.current.get(request.requestId)??now)<=10*60*1000)channel.request(request);
      }
    };
    replayPending(true);
    const timer=setInterval(()=>replayPending(),4000);
    return()=>{
      clearInterval(timer);
      channel.close();
      if(attachmentApprovalRef.current===channel)attachmentApprovalRef.current=null;
    };
  },[boardSummary.id,authUser.id,authUser.name,isStudent,demoMode,boardRealtimeAwake]);

  const addMediaFile = async (file: File, position?: Point, offset = 0) => {


    if (!canEdit) throw new Error("У вас доступ только для просмотра");
    if (file.size > 50 * 1024 * 1024) throw new Error(`${file.name}: файл больше 50 МБ`);
    const isPdf = file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
    const isImage = file.type.startsWith("image/");
    if (!isPdf && !isImage) throw new Error(`${file.name}: нужна фотография или PDF`);

    let width = 360;
    let height = isPdf ? 500 : 260;
    let imageSourceAspect:number|undefined;
    let imageCrop:Item["imageCrop"];
    if (isImage) {
      const url = URL.createObjectURL(file);
      try {
        const natural = await new Promise<{ width: number; height: number; crop:Item["imageCrop"] }>((resolve, reject) => {
          const image = new Image();
          image.onload = () => resolve({
            width: image.naturalWidth, height: image.naturalHeight,
            crop: detectImageContentCropFromElement(image)??undefined,
          });
          image.onerror = () => reject(new Error("Не удалось определить размер изображения"));
          image.src = url;
        });
        imageCrop=natural.crop??undefined;
        ({width,height}=initialImageSize(
          natural.width*(imageCrop?.width??1),
          natural.height*(imageCrop?.height??1)
        ));
        imageSourceAspect=natural.width/natural.height;
      } finally {
        URL.revokeObjectURL(url);
      }
    }

    const id = createId();
    const storedMime=(await putAsset(id, isPdf ? file.slice(0, file.size, "application/pdf") : file, boardSummary.id, !documentSyncEnabled));
    const rect = board.current?.getBoundingClientRect();
    const center = position ?? world({ x: (rect?.width ?? 800) / 2, y: (rect?.height ?? 600) / 2 });
    const item: Item = {
      id: createId(),
      kind: isPdf ? "pdf" : "image",
      x: center.x - width / 2 + offset,
      y: center.y - height / 2 + offset,
      width,
      height,
      imageSourceAspect,
      imageCrop,
      text: "",
      assetId: id,
      name: file.name,
      mime: storedMime || file.type || (isPdf ? "application/pdf" : "image/*"),
      notes: isStudent ? `student-media-request:${authUser.id}:${authUser.name}` : undefined,
      hidden: isStudent ? true : undefined,
    };
    if(isStudent){
      const approvalRequest:AttachmentApprovalRequest={
        requestId:createId(),studentId:authUser.id,studentName:authUser.name,
        assetId:id,name:file.name,mime:item.mime||file.type||"application/octet-stream",
        kind:isPdf?"pdf":"image",width,height,sentAt:Date.now(),
      };
      sendAttachmentRequest(approvalRequest);
      setSelected([]);
      setTool("select");
      setNotice("Вложение отправлено преподавателю на согласование");
      return item;
    }
    commit([...itemsRef.current,{...item,notes:undefined,hidden:undefined}]);

    setSelected([item.id]);
    setTool("select");
    return item;
  };

  const openLinkMediaEditor=(item?:Item)=>{
    if(!realBoardUI||!canEdit||!toolAllowedForRole("linkmedia"))return;
    const current=item?itemsRef.current.find(candidate=>candidate.id===item.id):undefined;
    if(item&&(!current||current.kind!=="linkmedia"||current.locked||structurallyLockedForStudent(current)))return;
    linkMediaBase.current=current??null;
    setLinkMediaEditId(current?.id??null);setLinkMediaUrl(current?.mediaUrl??"");setLinkMediaTitle(current?.mediaTitle??"");setLinkMediaOpen(true);
  };
  const saveLinkMedia=()=>{if(!realBoardUI||!canEdit||!toolAllowedForRole("linkmedia"))return;const info=resolveLinkMedia(linkMediaUrl);if(!info){setNotice("Нужна корректная ссылка http/https");return}const title=linkMediaTitle.trim()||({youtube:"YouTube",vimeo:"Vimeo",audio:"Аудио",video:"Видео",web:"Медиа по ссылке"} as const)[info.kind];if(linkMediaEditId){
    const base=linkMediaBase.current,latest=itemsRef.current.find(i=>i.id===linkMediaEditId);
    const result=base?.id===linkMediaEditId&&!structurallyLockedForStudent(latest)?mergeDetachedBoardItem(base,{...base,mediaUrl:info.sourceUrl,mediaTitle:title},latest,false,["mediaUrl","mediaTitle"]):null;
    if(result){commit(itemsRef.current.map(i=>i.id===result.id?result:i));setNotice("Ссылка мультимедиа обновлена")}
    else setNotice("Объект удалён или заблокирован другим участником");
    }else{const rect=board.current?.getBoundingClientRect();const center=world({x:(rect?.width??800)/2,y:(rect?.height??600)/2});const audio=info.kind==="audio";const item:Item={id:createId(),kind:"linkmedia",x:center.x-240,y:center.y-(audio?70:150),width:480,height:audio?140:300,text:"",mediaUrl:info.sourceUrl,mediaTitle:title};commit([...itemsRef.current,item]);setSelected([item.id]);setNotice("Мультимедиа добавлено без загрузки файла в хранилище")}setLinkMediaOpen(false);setLinkMediaEditId(null);setTool("select")};

  useEffect(()=>{if(demoMode||!canEdit)return;let raw=sessionStorage.getItem("onlinerepetitor.material.pick");if(!raw)return;sessionStorage.removeItem("onlinerepetitor.material.pick");(async()=>{try{const picked=JSON.parse(raw) as Pick<Material,"id"|"title"|"fileName"|"mime"|"storagePath">;if(!picked.id||!(picked.mime.startsWith("image/")||picked.mime==="application/pdf")){setNotice("На доску сейчас можно вставить изображение или PDF");return}const blob=await materialBlob(picked as Material);const file=new File([blob],picked.fileName,{type:picked.mime});await addMediaFile(file);await markMaterialUsed(picked.id);setNotice(`Материал «${picked.title}» добавлен на доску`)}catch(e){setNotice(e instanceof Error?e.message:"Не удалось добавить материал")}})()},[boardSummary.id,canEdit,demoMode]);

  const recordServerApprovalHistory=()=>{
    if(!usePersonalUndo)return;
    for(const [id,item] of pendingApprovalHistory.current){
      if(!itemsRef.current.some(candidate=>candidate.id===id))continue;
      pendingApprovalHistory.current.delete(id);
      const edit=personalBoardEdit([],[item]);
      if(edit){
        const stack=personalHistory.current;
        stack.entries=[...stack.entries.slice(0,stack.cursor),edit].slice(-80);
        stack.cursor=stack.entries.length;
        if(!gesture.current)setSelected([id]);
      }
    }
  };
  useEffect(()=>{recordServerApprovalHistory()},[items]);
  const decideServerAttachment=(request:AttachmentApprovalRequest,approved:boolean,position?:Point)=>{
    if(pendingApprovals.current.has(request.requestId))return;
    pendingApprovals.current.set(request.requestId,request);
    setNotice("Сохраняем решение преподавателя…");
    void selfhostDecideAttachment(boardSummary.id,request.requestId,approved,position).then(response=>{
      if(!boardMounted.current)return;
      const decision=response.result;
      cacheAttachmentDecision({requestId:decision.request_id,studentId:decision.target_user_id,
        approved:decision.approved,name:decision.attachment_name,durable:true});
      setAttachmentRequests(current=>current.filter(x=>x.requestId!==request.requestId));
      // Only the teacher whose transaction inserted the item gets a personal
      // undo step. Another teacher's successful decision is not our action.
      if(response.inserted_item){
        const item=parseDocument(JSON.stringify({version:1,title:"",view:{x:0,y:0,zoom:1},items:[response.inserted_item]})).items[0];
        pendingApprovalHistory.current.set(item.id,item);
        recordServerApprovalHistory();
      }
      setNotice(decision.approved?`Вложение «${decision.attachment_name}» одобрено`:`Вложение «${decision.attachment_name}» отклонено`);
    }).catch(error=>{
      if(boardMounted.current)setNotice(error instanceof Error?error.message:"Не удалось сохранить решение");
    }).finally(()=>pendingApprovals.current.delete(request.requestId));
  };
  const approveAttachmentRequest=(request:AttachmentApprovalRequest)=>{
    if(isStudent||!canEdit||boardResumePendingRef.current)return;

    if(selfhostMode&&request.durable){
      const rect=board.current?.getBoundingClientRect();
      const center=world({x:(rect?.width??800)/2,y:(rect?.height??600)/2});
      decideServerAttachment(request,true,{x:center.x-request.width/2,y:center.y-request.height/2});
      return;
    }
    if(attachmentExists(acknowledgedBoardData.current,request)){
      rememberAttachmentDecision(request,true);
      setAttachmentRequests(current=>current.filter(x=>x.requestId!==request.requestId));
      return;
    }
    if(itemsRef.current.some(item=>item.assetId===request.assetId)){
      pendingApprovals.current.set(request.requestId,request);
      flushSave();return;
    }
    const rect=board.current?.getBoundingClientRect();
    const center=world({x:(rect?.width??800)/2,y:(rect?.height??600)/2});
    const item:Item={
      id:"approved-media-"+request.requestId,kind:request.kind,x:center.x-request.width/2,y:center.y-request.height/2,
      width:request.width,height:request.height,text:"",assetId:request.assetId,name:request.name,mime:request.mime,
      ...(request.kind==="image"?{imageSourceAspect:request.width/request.height}:{}),
    };
    pendingApprovals.current.set(request.requestId,request);
    commit([...itemsRef.current,item]);
    if(!itemsRef.current.some(candidate=>candidate.id===item.id)){
      pendingApprovals.current.delete(request.requestId);return;
    }
    setSelected([item.id]);setTool("select");
    if(!documentSyncEnabled)confirmAttachmentDecisions(currentDocument());
    else setNotice("Вложение сохраняется на сервере…");
  };
  const rejectAttachmentRequest=(request:AttachmentApprovalRequest)=>{
    if(isStudent||!canEdit)return;
    if((selfhostMode)&&request.durable){decideServerAttachment(request,false);return;}
    if(pendingApprovals.current.has(request.requestId)){setNotice("Вложение уже сохраняется на сервере");return;}
    setAttachmentRequests(current=>current.filter(x=>x.requestId!==request.requestId));
    rememberAttachmentDecision(request,false);
    setNotice(`Вложение «${request.name}» отклонено`);
  };
  const openAttachmentRequest=async(request:AttachmentApprovalRequest)=>{
    try {
      const blob=await ((readBoardAsset(request.assetId)));
      if(!blob){setNotice("Не удалось загрузить вложение для предпросмотра");return}
      if((usesEmbeddedPdf())){setAttachmentPreview({blob,name:request.name,kind:request.kind});return;}
      const url=URL.createObjectURL(blob);window.open(request.kind==="pdf"?`${url}#page=1`:url,"_blank","noopener,noreferrer");window.setTimeout(()=>URL.revokeObjectURL(url),60000);
    }catch{setNotice("Не удалось загрузить вложение для предпросмотра");}
  };

  const openMediaAsset = async (item: Item) => {
    if ((item.kind !== "image" && item.kind !== "pdf") || !item.assetId) return;
    try {
      const blob = await readBoardAsset(item.assetId);
      if (!blob) { setNotice("Исходный файл не найден в хранилище"); return; }
      if(usesEmbeddedPdf()){setAttachmentPreview({blob,name:item.name||(item.kind==="pdf"?"document.pdf":"Изображение"),kind:item.kind,page:item.pdfPage});return;}
      const url = URL.createObjectURL(blob);
      const targetUrl = item.kind === "pdf" ? `${url}#page=${Math.max(1, item.pdfPage ?? 1)}` : url;
      window.open(targetUrl, "_blank", "noopener,noreferrer");
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    }catch{setNotice("Не удалось открыть исходный файл");}
  };

  const downloadMediaAsset = async (item: Item) => {
    if ((item.kind !== "image" && item.kind !== "pdf") || !item.assetId) return;
    try {
      const blob = await readBoardAsset(item.assetId);
      if (!blob) { setNotice("Исходный файл не найден в хранилище"); return; }
      const saved = await saveExport(blob, item.name || (item.kind === "pdf" ? "document.pdf" : "image"));
      setNotice(saved ? "Файл сохранён" : "Сохранение отменено");
    } catch (error) { setNotice(error instanceof Error ? error.message : "Не удалось сохранить исходный файл"); }
  };

  const setPdfPage = (rendered: Item, page: number) => {
    const item=resolvePdfAction(itemsRef.current,rendered,canEdit,pdfPageCount);
    if(!item||!pdfPageCount)return;
    const nextPage = nextPdfPage(page,pdfPageCount);
    if (nextPage === (item.pdfPage ?? 1)) return nextPage;
    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, pdfPage: nextPage } : candidate));

    const message=`PDF · страница ${nextPage}`;
    setNotice(message);
    return nextPage;
  };

  const changePdfPage = (rendered: Item, delta: number) => {
    const item=resolvePdfAction(itemsRef.current,rendered,canEdit,pdfPageCount);
    if(item)setPdfPage(item,(item.pdfPage??1)+delta);
  };
  const duplicateNextPdfPage = (rendered: Item) => {
    const item=resolvePdfAction(itemsRef.current,rendered,canEdit,pdfPageCount);
    if(!item||!pdfPageCount||(item.pdfPage??1)>=pdfPageCount)return;
    const copy: Item = {
      ...deepItem(item),
      id: createId(),
      x: item.x + item.width + 28,
      y: item.y,
      pdfPage: Math.max(1, (item.pdfPage ?? 1) + 1),
      groupId: undefined,
      locked: (false),
    };
    commit([...itemsRef.current, copy]);

    setSelected([copy.id]);
    const message=`Добавлена страница PDF ${copy.pdfPage} рядом`;
    setNotice(message);
  };

  const spreadPdfPages = (rendered: Item, count: 3 | 5) => {
    const item=resolvePdfAction(itemsRef.current,rendered,canEdit,pdfPageCount);
    if(!item||!pdfPageCount)return;
    const gap = 28, cols = count <= 3 ? count : 3;
    const copies: Item[] = [];
    for (let n = 1; n < count && (item.pdfPage??1)+n<=pdfPageCount; n++) {
      const col = n % cols, row = Math.floor(n / cols);
      copies.push({ ...deepItem(item), id: createId(), x: item.x + col * (item.width + gap), y: item.y + row * (item.height + gap), pdfPage: Math.max(1, (item.pdfPage ?? 1) + n), groupId: undefined, locked: false });
    }
    if(!copies.length)return;
    commit([...itemsRef.current, ...copies]);

    setSelected([item.id, ...copies.map((copy) => copy.id)]);
    const message=`Разложено страниц PDF: ${copies.length+1}`;
    setNotice(message);
  };

  // Native non-passive listener prevents browser zoom on Ctrl + wheel.
  useEffect(() => {
    const element = board.current!;
    const wheel = (e: WheelEvent) => {
      const target=e.target as HTMLElement;
      // The board installs its own non-passive native wheel listener. React's
      // map onWheel runs later in the event path, so stop board zoom/pan HERE
      // before the map's local wheel handler sees the same event.
      if(target.closest(".lektrus-atlas-map-box") && canEdit && !target.closest(".lektrus-atlas--board-selection")){
        e.preventDefault();
        return;
      }
      if (target.closest("textarea")) return;
      e.preventDefault();
      if (gesture.current) return;
      const settings=controlSettingsRef.current;
      const unit=e.deltaMode===1?16:e.deltaMode===2?element.clientHeight:1;
      const ctrl=e.ctrlKey||e.metaKey;
      const useZoom=ctrl ? settings.wheel!=="zoom" : settings.wheel==="zoom";
      const current=viewerPendingPan.current??viewRef.current;
      let next:View;
      if(useZoom){
        const direction=settings.invertZoom?-1:1;
        const factor=Math.exp(-e.deltaY*unit*.002*settings.zoomSpeed*direction);
        const zoom=Math.max(.1,Math.min(8,current.zoom*factor));
        if(!panBoardBounds.current){
          const rect=element.getBoundingClientRect();
          panBoardBounds.current={left:rect.left,top:rect.top};
        }
        const anchor={x:e.clientX-panBoardBounds.current.left,y:e.clientY-panBoardBounds.current.top};
        next={zoom,
          x:anchor.x-(anchor.x-current.x)*zoom/current.zoom,
          y:anchor.y-(anchor.y-current.y)*zoom/current.zoom};
      }else{
        const dx=e.deltaX*unit*settings.panSpeed,dy=e.deltaY*unit*settings.panSpeed;
        const shiftHorizontal=settings.horizontalShift&&e.shiftKey&&Math.abs(dx)<Math.abs(dy);
        next={...current,x:current.x-(shiftHorizontal?dy:dx),
          y:current.y-(shiftHorizontal?0:dy)};
      }
      // Wheel events can arrive >100 times/second on trackpads. Follow them
      // through the same compositor path as a finger; commit the React view
      // only when the wheel stream becomes idle, not on each delta.
      scheduleViewerPan(next);
      if(viewerWheelTimer.current!==null)clearTimeout(viewerWheelTimer.current);
      viewerWheelTimer.current=window.setTimeout(()=>finishViewerPan(),90);
    };
    element.addEventListener("wheel", wheel, { passive: false });
    return () => element.removeEventListener("wheel", wheel);
  });

  const touchStart=(e:PE<HTMLElement>)=>{
    if(e.pointerType!=="touch")return;
    if(touchPoints.current.has(e.pointerId))return;
    // Android sometimes removes a captured object before pointerup reaches it.
    // A new PRIMARY touch cannot belong to the abandoned multi-touch session.
    if(e.isPrimary && touchPoints.current.size){
      touchPoints.current.clear();
      consumedTouchIds.current.clear();
      pinchState.current=null;
      pinchSelectionSnapshot.current=null;
      if(eraserSession.current)cancelEraser();
      if(gesture.current)end(true);
      setPanning(false);
    }
    if(touchPoints.current.size===0)pinchSelectionSnapshot.current=[...selected];
    touchPoints.current.set(e.pointerId,local(e.clientX,e.clientY));
    if(touchPoints.current.size===2){
      // Use the latest scheduled view so adding a second finger during a pan
      // does not jump back to the previous React paint.
      const pinchBaseView=viewerPendingPan.current??viewRef.current;
      // Mark BOTH fingers consumed before releasing the old pointer capture.
      // lostpointercapture must not unregister a finger that is still down.
      for(const id of touchPoints.current.keys())consumedTouchIds.current.add(id);
      // Two fingers always navigate. Discard an unfinished eraser preview
      // before zooming; otherwise its pointer capture outlives the gesture.
      if(eraserSession.current)cancelEraser();
      // A pan keeps its current viewport; an object transform is cancelled.
      end(gesture.current?.mode!=="pan");
      // The first touch may have selected an object before the second arrived.
      // Restore the selection that existed before the gesture began.
      setSelected(pinchSelectionSnapshot.current??[]);
      suppressTouchClickUntil.current=Date.now()+500;
      for(const id of touchPoints.current.keys())consumedTouchIds.current.add(id);
      const pts=[...touchPoints.current.values()];
      const center={x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2};
      pinchState.current={distance:Math.max(1,Math.hypot(pts[1].x-pts[0].x,pts[1].y-pts[0].y)),center,view:{...pinchBaseView}};
      setPanning(true);
    }
  };
  const touchMove=(e:PE<HTMLElement>)=>{
    if(e.pointerType!=="touch"||!touchPoints.current.has(e.pointerId))return false;
    touchPoints.current.set(e.pointerId,local(e.clientX,e.clientY));
    const pinch=pinchState.current;
    if(!pinch||touchPoints.current.size<2)return consumedTouchIds.current.has(e.pointerId);
    e.preventDefault();
    const pts=[...touchPoints.current.values()];
    const center={x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2};
    const distance=Math.max(1,Math.hypot(pts[1].x-pts[0].x,pts[1].y-pts[0].y));
    const zoom=Math.max(.1,Math.min(8,pinch.view.zoom*distance/pinch.distance));
    const anchoredX=(pinch.center.x-pinch.view.x)/pinch.view.zoom;
    const anchoredY=(pinch.center.y-pinch.view.y)/pinch.view.zoom;
    scheduleViewerPan({zoom,x:center.x-anchoredX*zoom,y:center.y-anchoredY*zoom});
    return true;
  };
  const touchEnd=(e:{pointerType:string;pointerId:number})=>{
    if(e.pointerType!=="touch")return false;
    // A map/widget owns its own fingers. Do not let their pointerup reset
    // an unrelated board pinch, pan or object gesture.
    const tracked=touchPoints.current.has(e.pointerId);
    const consumed=consumedTouchIds.current.delete(e.pointerId);
    if(!tracked&&!consumed)return false;
    touchPoints.current.delete(e.pointerId);
    if(touchPoints.current.size<2){
      pinchState.current=null;
      setPanning(false);
      finishViewerPan();
    }
    if(touchPoints.current.size===0)pinchSelectionSnapshot.current=null;
    return consumed;
  };

  const end = (cancel = false) => {
    // Never let an old animation frame redraw a transform AFTER release,
    // pinch cancellation, tool switch or collaborator reconciliation.
    if(objectTransformFrame.current!==null){
      cancelAnimationFrame(objectTransformFrame.current);
      objectTransformFrame.current=null;
    }
    pendingObjectTransform.current=null;
    const g = gesture.current;
    finishViewerPan(cancel,g?.view);
    if (!g) return;



    const dragPreview=compositorDrag.current?.gesture===g?compositorDrag.current:null;
    const rotatePreview=compositorRotation.current?.gesture===g?compositorRotation.current:null;
    const groupRotatePreview=compositorGroupRotation.current?.gesture===g
      ?compositorGroupRotation.current:null;
    const resizePreview=compositorResize.current?.gesture===g
      ?compositorResize.current:null;
    if(dragPreview){
      // The linked arrow geometry is materialized BEFORE the finished peer
      // packet, rather than snapping to the updated anchor after server save.
      itemsRef.current=cancel?(g.restore??g.before):syncBoundConnectors(
        translatedBoardDragItems(
          g.before,dragPreview.selected,dragPreview.dx,dragPreview.dy));
    }else if(rotatePreview){
      itemsRef.current=cancel?(g.restore??g.before):g.before.map(item=>
        item.id===rotatePreview.id?{...item,rotation:rotatePreview.rotation}:item);
    }else if(groupRotatePreview){
      if(cancel)itemsRef.current=g.restore??g.before;
      else{
        const latest=new Map(groupRotatePreview.poses.map(item=>[item.id,item] as const));
        itemsRef.current=g.before.map(item=>latest.get(item.id)??item);
      }
    }else if(resizePreview){
      if(cancel)itemsRef.current=g.restore??g.before;
      else{
        const latest=new Map(resizePreview.poses.map(item=>[item.id,item] as const));
        itemsRef.current=g.before.map(item=>latest.get(item.id)??item);
      }
    }
    gesture.current = null;
    // The last pointer sample is applied synchronously before end(). Send it
    // immediately, even if the throttle currently holds an older preview.
    // Cancellation sends the ORIGINAL geometry so a remote viewer rolls back
    // smoothly. The authoritative RPC save still decides the persisted result.
    if(canEdit&&membershipCanSend()&&g.ids.length&&
      (g.mode==="drag"&&g.dragging||
       g.mode==="hand-smart"&&g.dragging&&g.handMoveSelection||
       g.mode==="resize"||g.mode==="rotate"||g.mode==="connector-end")){
      const finalItems=cancel?(g.restore??g.before):itemsRef.current;
      const origins=getGestureOrigins(g);
      const poses:BoardObjectPose[]=[];
      for(const index of gestureIndices.current.get(g)??[]){
        const item=finalItems[index];
        if(item&&origins.has(item.id))
          poses.push(toBoardObjectPose(item,origins.get(item.id)!));
      }
      if(poses.length>0)workChannel.current?.publishTransform(poses,true);
    }
    if(g.mode==="draw"&&g.ink){
      finishDurableInk(g,cancel);
    } else if (cancel) {
      if(g.mode!=="pan"&&g.mode!=="marquee"&&g.mode!=="lasso")display(g.restore ?? g.before);
      setView(g.view);
    } else if (g.mode === "hand-smart") {
      if (g.dragging) {
        if (g.handMoveSelection) {
          if(dragPreview)flushSync(()=>commit(itemsRef.current,{immediatePaint:true,objectBaseline:g.before}));
          else commit(itemsRef.current,{objectBaseline:g.before});
        }
      } else {
        setSelected(g.handHitIds ?? []);
      }
    } else if (g.mode === "drag" || g.mode === "erase" || g.mode === "resize" || g.mode === "rotate" || g.mode === "connector-end") {
      if(dragPreview||rotatePreview||groupRotatePreview||resizePreview)
            flushSync(()=>commit(itemsRef.current,{immediatePaint:true,objectBaseline:g.before}));
      else commit(itemsRef.current,{objectBaseline:g.before});
    }
    else if (g.mode === "connector") {
      const startPoint = g.path[0];
      const endPoint = g.path[g.path.length - 1] ?? startPoint;
      if (Math.hypot(endPoint.x - startPoint.x, endPoint.y - startPoint.y) > 5 / g.view.zoom) {
        const connector = connectorItemFromPoints(startPoint, endPoint, connectorStyle, color, connectorWeight, createId(), connectorRouting, g.connectorStartBinding, g.connectorEndBinding, "",arrowHeadStyle,arrowHeadSize);
        commit([...g.before, connector]);
        setSelected([connector.id]);
        setTool("select");
      }
    }
    else if(g.mode==="marquee"){
      const startWorld={x:(g.start.x-g.view.x)/g.view.zoom,y:(g.start.y-g.view.y)/g.view.zoom};
      const last=g.path[g.path.length-1]??startWorld;
      const distance=Math.hypot((last.x-startWorld.x)*g.view.zoom,(last.y-startWorld.y)*g.view.zoom);
      const found=distance>4?itemsInsideRect(itemsRef.current,startWorld,last):[];
      setSelected(g.additive?[...new Set([...g.ids,...found])]:found);
    }
    else if (g.mode === "lasso") {
      // Lasso is a *selection* tool, never destructive. Ink is stored as
      // individual objects and uses geometric stroke/polygon intersection.
      const inkHits = inkIdsInLasso(itemsRef.current, g.path, g.view.zoom);
      const selectedGroups = new Set<string>();
      const selectedIds = new Set<string>(inkHits);
      if (g.path.length >= 3) {
        for (const item of itemsRef.current) {
          if (item.hidden || isInkItem(item)) continue;
          if (inside({x:item.x+item.width/2,y:item.y+item.height/2},g.path)) {
            selectedIds.add(item.id);
            if (item.groupId) selectedGroups.add(item.groupId);
          }
        }
        if (selectedGroups.size) {
          for (const item of itemsRef.current)
            if (!item.hidden && item.groupId && selectedGroups.has(item.groupId))
              selectedIds.add(item.id);
        }
      }
      const hits=[...selectedIds];
      setSelected(g.additive ? [...new Set([...g.ids,...hits])] : hits);
    }
    // React now owns the final coordinates. Clear the compositor translation
    // in the same JS turn so neither selection handles nor school widgets
    // briefly jump back to their original location.
    if(dragPreview){
      // Cancellation has no new React geometry to reset direct SVG writes.
      if(cancel)for(const target of dragPreview.deformed)
        paintBoardDeformedConnector(target,dragPreview.selected,0,0);
      clearBoardDragTranslation(dragPreview.elements,fastPanSelection.current);
      compositorDrag.current=null;
    }
    if(rotatePreview){
      clearBoardRotationPreview(rotatePreview.element,rotatePreview.outline);
      compositorRotation.current=null;
    }
    if(groupRotatePreview){
      clearGroupRotationFrame(groupRotatePreview.targets);
      if(cancel){
        // The selection overlay was moved imperatively too. A cancelled
        // rotation does not change the model, so React may not repaint it.
        const b=groupRotatePreview.bounds,v=g.view;
        groupRotatePreview.frame.style.left=`${b.x*v.zoom+v.x}px`;
        groupRotatePreview.frame.style.top=`${b.y*v.zoom+v.y}px`;
        groupRotatePreview.frame.style.width=`${b.width*v.zoom}px`;
        groupRotatePreview.frame.style.height=`${b.height*v.zoom}px`;
      }
      compositorGroupRotation.current=null;
    }
    if(resizePreview){
      // No React commit happens on cancellation, so restore the original
      // size and selection frame explicitly, without a stale visual outline.
      if(cancel)paintBoardResizePreview(
        resizePreview.targets,resizePreview.targets.map(t=>t.base),
        resizePreview.frame,g.view);
      // A successful flushSync has already committed the exact final CSS.
      compositorResize.current=null;
    }
    setPath([]);
    setMarqueeRect(null);
    setPreview(null);
    setPanning(false);
    clearGuides();
    if (board.current?.hasPointerCapture(g.pointer))
      board.current.releasePointerCapture(g.pointer);
    if (g.mode === "draw" && g.ink&&!g.inkInterrupted) {
      // Persist the final sample (or cancellation) without debounce.
      window.setTimeout(flushSave, 0);
    }
    // A collaborator's document is never applied in the middle of this stroke.
    // Resume any postponed reconciliation once the local gesture is committed.
    if (!remoteSaveInFlight.current && deferredRemote.current) {
      const delayed = deferredRemote.current;
      deferredRemote.current = null;
      // Pointer-up/cancel already finalized the gesture. Reconcile now,
      // before any queued microtask can save with the old expected version.
      receiveRemote.current(delayed);
    }
  };
  // Only authenticated own presence can announce a live Legacy role change.
  // Revoked/disconnected users have no roster row; absence alone is not a
  // viewer grant. Server-side authorization continues to reject access.
  membershipTransition.current=rows=>{
    if(!boardMounted.current||!selfhostMode||demoMode||layoutEditing||rollbackEditor||adminMaintenance||boardSummary.planReadOnly)return;
    const self=rows.find(user=>user.userId===authUser.id);
    if(!self)return;
    const participantRole=participantRoleFor(self.role,self.participantRole),fence=membershipWrite.current;
    if(fence.role===self.role&&fence.participant===participantRole)return;
    // Any own capability change retires closures with the old role.
    const changedAuthority=fence.role!==self.role||fence.participant!==participantRole;
    const alreadyRecovering=fence.reconciling,previousParticipant=fence.participant;
    fence.role=self.role;fence.participant=participantRole;
    if(changedAuthority){
      // Close the write fence synchronously BEFORE retiring pointer state.
      // Old asynchronous senders keep their old epoch even after regrant.
      fence.epoch++;fence.blocked=true;fence.reconciling=true;
      setMembershipRecovering(true);
      if(!alreadyRecovering){
        const drawing=gesture.current,erasing=eraserSession.current;
        cancelInkCheckpoint();
        // Retain every painted/unconfirmed byte as a separate draft, not an
        // automatic replay candidate. The accepted prefix is read from the
        // server after the in-flight writer has settled, never rolled back.
        try{
          let captured=currentDocument();
          // Include pointer samples already collected but not yet painted.
          if(drawing?.mode==="draw"&&drawing.ink&&!drawing.inkInterrupted)
            captured={...captured,items:writeDurableInk(captured.items,drawing.ink,drawing.path,drawing.view.zoom,authUser.id,drawing.sticker?.id)};
          if(erasing?.path.length){
            const erased=eraseInkAlongPath(captured.items,erasing.path,erasing.weight/2,
              item=>canRemoveBoardItem(item,authUser.id,isStudent,isBoardOwner),erasing.mode);
            const sweep=eraserSweepBounds(erasing.path),existing=new Set(captured.items.map(item=>item.id));
            captured={...captured,items:erased.map(item=>{
              const next=item.kind==="sticky"&&!item.hidden&&!item.locked&&canTransformBoardObject(item)?
                eraseStickerInk(item,erasing.path,erasing.weight/2,erasing.mode,sweep):item;
              return existing.has(next.id)?next:{...next,createdBy:authUser.id};
            })};
          }
          // Modal drafts are not yet part of the durable model. Retain the
          // open form values privately as well, but never replay these fields.
          const forms={table:tableEditorId?{id:tableEditorId,draft:tableDraft}:undefined,
            checklist:checklistEditorId?{id:checklistEditorId,draft:checklistDraft}:undefined,
            quiz:quizEditorId?{id:quizEditorId,draft:quizDraft}:undefined,
            flashcard:flashcardEditorId?{id:flashcardEditorId,draft:flashcardDraft}:undefined,
            graph:graphEditorId?{id:graphEditorId,draft:graphDraft}:undefined,
            formula:formulaEditorId?{id:formulaEditorId,draft:formulaDraft}:undefined,
            frameNotes:frameNotesEditorId?{id:frameNotesEditorId,draft:frameNotesDraft}:undefined};
          const hasForms=Object.values(forms).some(Boolean);
          const dirty=remoteSaveInFlight.current||documentFingerprint(captured)!==acknowledgedSharedContent.current||hasForms;
          const serialized=dirty?localDraftSerializer.draft(captured,acknowledgedBoardData.current,remoteVersion.current):null;
          fence.raw=serialized&&hasForms?serialized.slice(0,-1)+',"__lektrusPermissionForms":'+JSON.stringify(forms)+'}':serialized;
          fence.archived=fence.raw===null;
          setMembershipVolatileDraft(fence.raw);
        }catch{
          localBackupValid.current=false;
          try{fence.raw=localDraftSerializer.draft(currentDocument(),acknowledgedBoardData.current,remoteVersion.current);
            fence.archived=false;setMembershipVolatileDraft(fence.raw);}
          catch{/* Preserve disk recovery and the synchronous visible model. */}
        }
        if(drawing?.mode==="draw"&&drawing.ink)drawing.inkInterrupted=true;
        if(erasing){
          eraserSession.current=null;
          if(board.current?.hasPointerCapture(erasing.pointer))board.current.releasePointerCapture(erasing.pointer);
        }
        end(true);settleEraserRemote();
        textEditSession.current=null;setEditing(null);setSelected([]);setSpace(false);
        closeBoardAi();setImageCropEditorId(null);setGraphEditorId(null);setGraphDraft(null);
        setSchoolEditorItem(null);setBoardGeometryMode(null);setPendingMathItem(null);
        setChecklistEditorId(null);setQuizEditorId(null);setFlashcardEditorId(null);
        setTableEditorId(null);setFormulaEditorId(null);setFractionEditorId(null);setFrameNotesEditorId(null);
        setScienceEditorItem(null);setCircuitEditorItem(null);setAtomEditorItem(null);
        setPeriodicEditorItem(null);setChartEditorItem(null);setLinkMediaOpen(false);
        setSubjectToolsOpen(false);setSubjectBoardEditor(null);setPendingStudyItem(null);
        touchPoints.current.clear();consumedTouchIds.current.clear();
        pinchState.current=null;pinchSelectionSnapshot.current=null;
        rightPress.current=null;setRightPointerActive(false);
        if(eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden";
      }
      if(saveTimer.current!==null){clearTimeout(saveTimer.current);saveTimer.current=null;}
      if(remoteRetryTimer.current!==null){clearTimeout(remoteRetryTimer.current);remoteRetryTimer.current=null;}
      if(remoteBackupTimer.current!==null){clearTimeout(remoteBackupTimer.current);remoteBackupTimer.current=null;}
      pendingRemoteBackup.current=null;queuedRemoteSnapshot.current=null;lastInkGesture.current=null;
      // New token on every boundary prevents an old reconcile from clearing a
      // newer hold. Mark localStorage synchronously before any awaits.
      const token=createId();fence.token=token;
      fence.hold=markPermissionDraftHold(storageKey,token);
      // A quick reload may interrupt IndexedDB. Where localStorage can
      // retain the new archive immediately, protect the in-memory suffix too.
      if(fence.raw!==null&&!fence.archived)fence.archived=savePermissionDraftImmediately(storageKey,fence.raw);
      membershipNoticeRetry.current=null;
      selfhostLogBoardSync(boardSummary.id,{event:"permission_transition",role:participantRole,permission_previous_role:previousParticipant,
        version:remoteVersion.current??0,dirty:fence.raw!==null,local_backup_valid:fence.archived});
      setNotice("Права доступа изменились. Обновляем доску…",6000);
      setMembershipAttempt(value=>value+1);
    }
    onBoardChanged({...boardSummary,role:self.role,participantRole});
  };

  // Switching tools invalidates every in-flight gesture and capture.
  // Never leave an object drag or pinch attached to the next tool.
  useEffect(()=>{
    if(previousInteractionTool.current===tool)return;
    previousInteractionTool.current=tool;
    end(true);
    cancelEraser();
    touchPoints.current.clear();
    consumedTouchIds.current.clear();
    pinchState.current=null;
    pinchSelectionSnapshot.current=null;
    suppressTouchClickUntil.current=Date.now()+250;
    rightPress.current=null;
    setRightPointerActive(false);
    setPanning(false);
    setMarqueeRect(null);
    clearGuides();
    if(tool!=="select"&&tool!=="lasso")setSelected([]);
  },[tool]);
  // Some embedded widgets consume pointerup, and a captured element can be
  // removed mid-drag. A window-level fallback retires orphaned pointers.
  useEffect(()=>{
    const release=(event:PointerEvent)=>{
      if(touchPoints.current.has(event.pointerId)||consumedTouchIds.current.has(event.pointerId))touchEnd(event);
      if(eraserSession.current?.pointer===event.pointerId){
        cancelEraser();
      }
      if(gesture.current?.pointer===event.pointerId)end(true);
    };
    const blur=()=>{
      end(true);
      cancelEraser();
      touchPoints.current.clear();
      consumedTouchIds.current.clear();
      pinchState.current=null;
      pinchSelectionSnapshot.current=null;
      rightPress.current=null;
      setRightPointerActive(false);
      setPanning(false);
    };
    window.addEventListener("pointerup",release);
    window.addEventListener("pointercancel",release);
    window.addEventListener("blur",blur);
    return()=>{
      window.removeEventListener("pointerup",release);
      window.removeEventListener("pointercancel",release);
      window.removeEventListener("blur",blur);
    };
  },[tool,boardSummary.id]);
  const openBoardContextMenu = (clientX:number,clientY:number,domId?:string) => {
    if(!canEdit)return;
    finishEdit();
    const screen=local(clientX,clientY);
    const at=world(screen);
    const domIndex=domId?itemsRef.current.findIndex(item=>item.id===domId):-1;
    const ink=hitTestInk(itemsRef.current,at,12/Math.max(.1,view.zoom),domIndex);
    const id=ink?.id??domId;
    const hit=itemsRef.current.find(item=>item.id===id);
    if(hit){
      const family=familyIdsFor(hit);
      if(!family.every(member=>selected.includes(member)))setSelected(family);
    }else setSelected([]);
    setContextMenu({x:screen.x,y:screen.y});
  };
  // Capture and bubble must pick the same visible object, including raster
  // ink. Treating a canvas stroke as empty space clears a large selection.
  const boardPointerHit = (target:HTMLElement, p:Point, pointerType:string):Item|undefined => {
    let id=target.closest<HTMLElement>("[data-object]")?.dataset.object;
    if ((tool==="select"||tool==="hand"||tool==="lasso") && !space &&
        !target.closest("[data-transform-handle],[data-group-transform-handle],[data-connector-endpoint]")) {
      const domIndex=id?itemsRef.current.findIndex(item=>item.id===id):-1;
      const picked=hitTestInk(itemsRef.current,p,(pointerType==="touch"?18:10)/Math.max(0.1,view.zoom),domIndex);
      if(picked)id=picked.id;
    }
    return itemsRef.current.find(item=>item.id===(target.closest("[data-transform-handle]")&&selected.length===1?selected[0]:id)&&!item.hidden);
  };
  const selectionForHit=(hit:Item):string[]=>{
    const family=familyIdsFor(hit);
    return selected.includes(hit.id)?[...new Set([...selected,...family])]:family;
  };
  const down = (e: PE<HTMLElement>) => {
    if (gesture.current || eraserSession.current || (e.target as HTMLElement).closest("textarea"))
      return;
    if (e.button !== 0 && e.button !== 1) return;
    // Guard the actual canvas event too: a previously selected or shortcut
    // tool must never outlive a switch to a restricted testing role.
    if(tool!=="select"&&tool!=="hand"&&tool!=="lasso"&&!toolAllowedForRole(tool)){
      setTool("select");
      setNotice(canEdit?"Этот инструмент доступен преподавателю":"Эта доска открыта только для просмотра");
      return;
    }
    // A click outside an unselected shape palette only dismisses the tool.
    if (tool === "shape" && shapeType === null) {
      e.preventDefault();
      setTool("select");
      return;
    }
    const target = e.target as HTMLElement;
    finishEdit();
    const start = local(e.clientX, e.clientY);
    const p = world(start);
    if (contextMenu && !target.closest("[data-context-menu]")) setContextMenu(null);
    const connectorEndpointEl = target.closest<HTMLElement>("[data-connector-endpoint]");
    const connectorEndpoint = connectorEndpointEl?.dataset.connectorEndpoint;
    if ((tool === "select" || tool === "hand" || tool === "lasso") && connectorEndpoint && selected.length === 1) {
      const connector = itemsRef.current.find((item) => item.id === selected[0] && item.kind === "connector");
      if (connector && canEdit && !connector.locked && canTransformBoardObject(connector)) {

        e.preventDefault();
        e.stopPropagation();
        gesture.current = {
          pointer: e.pointerId, mode: "connector-end", handle: connectorEndpoint,
          transformItem: deepItem(connector), start, view, before: itemsRef.current, ids: [connector.id], path: [p], additive: false,
        };
        board.current!.setPointerCapture(e.pointerId);
        return;
      }
    }
    // Moving the common selection grip works even for embedded maps,
    // formulas, media frames and other widgets that consume pointer events.
    const groupGrip=target.closest<HTMLElement>("[data-group-selection-drag]");
    if((tool==="select"||tool==="hand"||tool==="lasso")&&groupGrip&&canEdit&&selected.length>1){
      const movable=itemsRef.current.filter(item=>selected.includes(item.id)&&
        !item.locked&&canTransformBoardObject(item)).map(item=>item.id);
      if(movable.length===selected.length){
        e.preventDefault();e.stopPropagation();
        gesture.current={pointer:e.pointerId,mode:"drag",start,view,
          before:itemsRef.current,ids:movable,path:[p],additive:false,dragging:true};
        board.current?.setPointerCapture(e.pointerId);
      }
      return;
    }
    const groupHandleEl = target.closest<HTMLElement>("[data-group-transform-handle]");
    const groupHandle = groupHandleEl?.dataset.groupTransformHandle;
    if ((tool === "select" || tool === "hand" || tool === "lasso") && groupHandle && canEdit && selected.length > 1 && !itemsRef.current.some((i) => selected.includes(i.id) && (i.locked||!canTransformBoardObject(i)))) {
      const bases = itemsRef.current.filter((i) => selected.includes(i.id)).map((i) => ({ ...i, points: i.points?.map((p) => ({ ...p })) }));

      const groupBounds = boundsOf(bases);
      if (groupBounds) {
        e.preventDefault();
        e.stopPropagation();
        gesture.current = {
          pointer: e.pointerId,
          mode: groupHandle === "rotate" ? "rotate" : "resize",
          handle: groupHandle,
          transformItems: bases,
          transformBounds: groupBounds,
          start,
          view,
          before: itemsRef.current,
          ids: bases.map((i) => i.id),
          path: [p],
          additive: false,
        };
        board.current!.setPointerCapture(e.pointerId);
        return;
      }
    }
    const hit=boardPointerHit(target,p,e.pointerType);
    const id=hit?.id;
    // Formula touch manipulation has its own direct drag path. Text spans and
    // nested fraction glyphs must not defer to browser text-selection gestures.
    if (hit?.kind === "formula" && (e.pointerType === "touch" || e.pointerType === "pen") &&
        (tool === "select" || tool === "hand") && !space && canEdit &&
        !hit.locked && canTransformBoardObject(hit) &&
        !e.shiftKey && !target.closest("[data-transform-handle]")) {
      const family = selectionForHit(hit);
      const movableIds = family.filter((member) => {
        const candidate = itemsRef.current.find((item) => item.id === member);
        return !!candidate && !candidate.locked && canTransformBoardObject(candidate);
      });
      if (movableIds.length && movableIds.length===family.length) {
        e.preventDefault();
        e.stopPropagation();
        setSelected(family);
        gesture.current = {
          pointer: e.pointerId,
          mode: "drag",
          start,
          view,
          before: itemsRef.current,
          ids: movableIds,
          path: [p],
          additive: false,
          dragging: true,
        };
        board.current?.setPointerCapture(e.pointerId);
        return;
      }
    }
    if (e.pointerType === "touch" && hit?.kind === "image" && (tool === "select" || tool === "hand") && !space && canCropImage(hit)) {
      const now = performance.now();
      const previousTap = imageTapRef.current;
      const isDoubleTap = !!previousTap && previousTap.id === hit.id && now - previousTap.at <= 420 && Math.hypot(e.clientX - previousTap.x, e.clientY - previousTap.y) <= 28;
      imageTapRef.current = { id: hit.id, at: now, x: e.clientX, y: e.clientY };
      if (isDoubleTap) {
        e.preventDefault();
        e.stopPropagation();
        imageTapRef.current = null;
        setSelected([hit.id]);
        setImageCropEditorId(hit.id);
        return;
      }
    }
    const handleEl = target.closest<HTMLElement>("[data-transform-handle]");
    const transformHandle = handleEl?.dataset.transformHandle;
    if ((tool === "select" || tool === "hand" || tool === "lasso") && transformHandle && hit && canEdit && !hit.locked && canTransformBoardObject(hit) && selected.length === 1 && selected[0] === hit.id) {

      e.preventDefault();
      e.stopPropagation();
      gesture.current = {
        pointer: e.pointerId,
        mode: transformHandle === "rotate" ? "rotate" : "resize",
        handle: transformHandle,
        transformItem: { ...hit, points: hit.points?.map((p) => ({ ...p })) },
        imageAspect:hit.kind==="image"?imageAspect(hit):undefined,
        start,
        view,
        before: itemsRef.current,
        ids: [hit.id],
        path: [p],
        additive: false,
      };
      board.current!.setPointerCapture(e.pointerId);
      return;
    }
    if (
      tool === "text" &&
      hit &&
      !hit.locked &&
      !space &&
      e.button === 0 &&
      hit.kind === "text"
    ) {
      e.preventDefault();
      startEdit(hit);
      return;
    }
    let mode: Gesture["mode"] = "drag";
    let ids = selected;
    if (tool === "hand" && !space && e.button === 0) {
      const family = hit ? familyIdsFor(hit) : [];
      const hitIsSelected = !!hit && selected.includes(hit.id);
      const dragSelection = hit ? selectionForHit(hit) : [];
      const movableIds = canEdit?dragSelection.filter((member) => {
        const candidate=itemsRef.current.find((item) => item.id === member);
        return !!candidate && !candidate.locked && canTransformBoardObject(candidate);
      }):[];
      if (e.pointerType === "touch" && hit) setSelected(dragSelection);

      /* Touch needs capture immediately. Waiting for the movement threshold on
         Android can produce pointercancel/retargeting, which made selected
         attachments jump a few pixels and then snap back. For an already
         selected object use the proven normal drag path from pointerdown. */
      if (e.pointerType === "touch" && hit && movableIds.length && movableIds.length===dragSelection.length) {
        e.preventDefault();
        e.stopPropagation();
        gesture.current = {
          pointer:e.pointerId,
          mode:"drag",
          start,
          view,
          before:itemsRef.current,
          ids:movableIds,
          path:[p],
          additive:false,
          dragging:true,
        };
        board.current?.setPointerCapture(e.pointerId);
        return;
      }

      gesture.current = {
        pointer:e.pointerId,
        mode:"hand-smart",
        start,
        view,
        before:itemsRef.current,
        ids:movableIds,
        path:[p],
        additive:false,
        handHitIds:hitIsSelected?dragSelection:family,
        handMoveSelection:hitIsSelected && movableIds.length>0 && movableIds.length===dragSelection.length,
      };
      /* Capture a single touch as well: board has touch-action:none, so this
         does not break panning, while keeping the same pointer stream alive. */
      if (e.pointerType === "touch") {
        e.preventDefault();
        board.current?.setPointerCapture(e.pointerId);
      }
      return;
    }
    if (e.button === 1 || space) {
      mode = "pan";
      setPanning(true);
    } else if (tool === "lasso") {
      if(hit&&selected.includes(hit.id)&&!e.shiftKey&&canEdit&&
         !itemsRef.current.some(item=>selected.includes(item.id)&&(item.locked||!canTransformBoardObject(item)))){
        mode="drag";
      }else{
        mode = "lasso";
        setPath([p]);
      }
    } else if (tool === "pen" || tool === "marker") {
      mode = "draw";
      setSelected([]);
    } else if (tool === "connector") {
      mode = "connector";
      setSelected([]);
    } else if (tool === "media") { mediaInput.current?.click(); setTool("select"); return;
    } else if (tool === "linkmedia") { openLinkMediaEditor(); return;
    } else if (tool === "frame") {
      e.preventDefault();
      const item: Item = {
        id: createId(), kind: "frame",
        x: p.x - 320, y: p.y - 210, width: 640, height: 420,
        text: "Новый фрейм", color: "#8b8f9a", presentationOrder: Math.max(-1, ...itemsRef.current.filter((candidate) => candidate.kind === "frame").map((candidate, indexValue) => candidate.presentationOrder ?? indexValue)) + 1,
      };

      commit([item, ...itemsRef.current]);
      setSelected([item.id]);
      setTool("select");
      window.setTimeout(() => startEdit(item), 0);
      return;
    } else if (tool === "table") {
      e.preventDefault();
      const rows = 3, cols = 3;
      const cells = ["Заголовок 1", "Заголовок 2", "Заголовок 3", "", "", "", "", "", ""];
      const item: Item = { id: createId(), kind: "table", x: p.x - 220, y: p.y - 130, width: 440, height: 260, text: "", tableRows: rows, tableCols: cols, tableCells: cells, tableHeader: true, fontSize: 13 };

      commit([...itemsRef.current, item]);
      setSelected([item.id]);
      setTool("select");
      openTableEditor(itemsRef.current.find(candidate=>candidate.id===item.id)??item);
      return;
    } else if (tool === "graph") {
      e.preventDefault();
      // Creation is staged just like contour-map editing: only Save inserts
      // the finished drawing onto the shared board.
      const item=makeMathPresetItem("free",p.x,p.y,createId());
      setPendingMathItem(item);
      setSelected([]);setTool("select");
      openGraphEditor(item);
      return;
    } else if (tool === "formula") {
      e.preventDefault();
      const item: Item = { id: createId(), kind: "formula", x: p.x - 190, y: p.y - 70, width: 380, height: 140, text: "x^2 + y^2 = r^2", fontSize: 28, color: "#20242c" };

      commit([...itemsRef.current, item]);
      setSelected([item.id]);
      setTool("select");
      window.setTimeout(() => openFormulaEditor(item), 0);
      return;
    } else if (tool === "checklist" || tool === "quiz" || tool === "flashcard") {
      e.preventDefault();
      beginStudyCreation(tool,p);
      return;
    } else if (tool === "cover") {
      e.preventDefault();
      const item: Item = { id: createId(), kind: "cover", x: p.x - 85, y: p.y - 90, width: 170, height: 180, text: "", coverOpen: false, coverOpacity: 1, fontSize: 17, color: "#5355c9" };
      commit([...itemsRef.current, item]);

      setSelected([item.id]);
      setTool("select");
      window.setTimeout(() => startEdit(item), 0);
      return;
    } else if (tool === "sticky" || tool === "text" || tool === "shape") {
      e.preventDefault();
      const width = tool === "text" ? 260 : 220,
        height = tool === "text" ? 100 : 170;
      const item: Item = {
        id: createId(),
        kind: tool,
        x: p.x - width / 2,
        y: p.y - height / 2,
        width,
        height,
        text: "",
        ...(tool === "shape" ? { shapeType: shapeType ?? "rectangle", color: "#6064d4" } : {}),
        ...(tool === "sticky" ? { color: "#fff3a6" } : {}),
        ...(tool === "text" ? { color: "#202124", fontSize: 20, textAlign: "left" as const, fontWeight: "normal" as const, fontStyle: "normal" as const, textDecoration: "none" as const, textList: "none" as const, lineHeight: 1.45 } : {}),
      };
      commit([...itemsRef.current, item]);
      setSelected([item.id]);
      setTool("select");
      if (item.kind === "text") startEdit((item));
      return;
    } else if (id && hit) {
      const family = familyIdsFor(hit);
      if (e.shiftKey) {
        const wholeFamilySelected = family.every((member) => selected.includes(member));
        ids = wholeFamilySelected
          ? selected.filter((member) => !family.includes(member))
          : [...new Set([...selected, ...family])];
      } else {
        ids = selectionForHit(hit);
      }
      setSelected(ids);
      if (!canTransformBoardObject(hit)) return;
      if (!ids.includes(id) || ids.some((member) => !canTransformBoardObject(itemsRef.current.find((item) => item.id === member)))) return;
    } else if(tool==="select" && !space && e.button===0){
      // Dragging from empty canvas selects all objects intersecting a rectangle.
      // It is a viewport-only gesture and never creates a board document revision.
      mode="marquee";
      ids=selected;
      setMarqueeRect(null);
    } else {
      setSelected([]);
      return;
    }
    if (mode === "drag" && hit?.kind === "frame" && ids.includes(hit.id)) {
      const carried = containedByFrame(hit, itemsRef.current)
        .filter((item) => !item.locked && !(item.kind === "connector" && (item.connectorStartBinding || item.connectorEndBinding)))
        .map((item) => item.id);
      ids = [...new Set([...ids, ...carried])];
      if (carried.length) setNotice(`Фрейм перемещается вместе с содержимым: ${carried.length}`);
    }
    let gestureBefore = itemsRef.current;
    let restoreBefore: Item[] | undefined;
    if (mode === "drag" && e.altKey && ids.length) {
      if(isStudent && ids.some(member=>structurallyLockedForStudent(itemsRef.current.find(item=>item.id===member)))) return;
      const original = itemsRef.current;
      const copies = cloneItems(original.filter((item) => ids.includes(item.id)), 0);
      if (copies.length) {
        restoreBefore = original;
        gestureBefore = [...original, ...copies];
        display(gestureBefore);
        ids = copies.map((item) => item.id);
        setSelected(ids);
        setNotice("Создана копия · продолжайте перетаскивать");
      }
    }
    if (mode !== "drag") e.preventDefault();
    const connectorStartHit = mode === "connector"
      ? connectorAnchor(p, (itemsRef.current), 18 / view.zoom)
      : null;
    const gesturePoint = mode === "connector"
      ? (connectorStartHit?.point ?? p)
      : p;
    const sticker=mode==="draw"?stickerAt(gestureBefore,p):undefined;
    gesture.current = {
      pointer: e.pointerId,
      mode,
      start,
      view,
      before: gestureBefore,
      restore: restoreBefore,
      ids,
      path: [gesturePoint],
      additive: e.shiftKey,
      connectorStartBinding: connectorStartHit?.binding,
      sticker:sticker&&!sticker.locked&&canTransformBoardObject(sticker)?sticker:undefined,
      ink:
        tool === "pen" || tool === "marker"
          ? {
              id: createId(),
              kind: tool,
              color: tool === "marker" ? markerColor : penColor,
              weight: tool === "marker" ? markerWeight : weight,
            }
          : undefined,
    };
    if (mode === "draw") {
      const active=gesture.current;
      lastInkGesture.current=active.ink!.id;
      inkLastCheckpoint.current=0;
      setActiveDrawingId(active.sticker?null:active.ink!.id);
      inkLastBackup.current=Date.now();
      paintDurableInk(active);
    }
    if (mode === "connector") {
      setPreview(connectorItemFromPoints(gesturePoint, gesturePoint, connectorStyle, color, connectorWeight, createId(), connectorRouting, connectorStartHit?.binding,undefined,"",arrowHeadStyle,arrowHeadSize));
    }
    // Desktop mouse drag keeps double-click semantics. Touch must be captured immediately,
    // otherwise Android may retarget/cancel the pointer before selection drag starts.
    if (e.pointerType === "touch" || e.pointerType === "pen") { e.preventDefault(); e.stopPropagation(); }
    if (mode !== "drag" || e.pointerType === "touch" || e.pointerType === "pen") board.current!.setPointerCapture(e.pointerId);
  };
  const scheduleGesturePaint = () => {
    if (gesturePaintFrame.current != null) return;
    gesturePaintFrame.current = requestAnimationFrame(() => {
      gesturePaintFrame.current = null;
      const active = gesture.current;
      if (!active) return;
      if (active.mode === "lasso") {
        setPath([...active.path]);
      } else if (active.mode === "connector") {
        const startPoint = active.path[0];
        const endPoint = active.path[active.path.length - 1] ?? startPoint;
        setPreview(connectorItemFromPoints(startPoint, endPoint, connectorStyle, color, connectorWeight, createId(), connectorRouting, active.connectorStartBinding, active.connectorEndBinding,"",arrowHeadStyle,arrowHeadSize));
      }
    });
  };

  const dragSnapCache = useRef(new WeakMap<Gesture,{
    selected:Set<string>; moving:Bounds|null; snapIndex:BoardDragSnapIndex;
  }>());
  const paintCompositorDrag=(g:Gesture,dx:number,dy:number):boolean=>{
    let preview=compositorDrag.current;
    if(preview?.gesture!==g){
      const selected=new Set(g.ids);
      const plan=planCompositeBoardDrag(g.before,selected);
      if(!plan)return false;
      const {linked}=plan;
      const origins=getGestureOrigins(g);
      const liveBases:BoardObjectPose[]=[];
      for(const index of gestureIndices.current.get(g)??[]){
        const item=g.before[index];
        const origin=item&&origins.get(item.id);
        if(item&&origin&&(selected.has(item.id)||linked.has(item.id)||plan.deformed.has(item.id)))
          liveBases.push(toBoardObjectPose(item,origin));
      }
      const elements:HTMLElement[]=[];
      const deformed:ConnectorDragTarget<Item>[]=[];
      const deformedById=new Map<string,Item>();
      const byId=new Map(g.before.filter(item=>plan.deformed.has(item.id)).map(item=>[item.id,item] as const));
      for(const el of fastPanWorld.current?.querySelectorAll<HTMLElement>(".board-object[data-object]")??[]){
        const id=el.dataset.object??"";
        if(selected.has(id)||linked.has(id))elements.push(el);
        if(!plan.deformed.has(id))continue;
        const item=byId.get(id);
        const svg=el.querySelector<SVGSVGElement>("svg.connector-svg");
        const line=svg?.querySelector<SVGLineElement>(":scope > line");
        // Direct child only: never mutate the SVG marker definitions.
        const path=svg?.querySelector<SVGPathElement>(":scope > path");
        if(!item||!svg||(!line&&!path))return false;
        deformed.push({
          item,line:line??null,path:path??null,
          label:svg.querySelector<SVGGElement>(".connector-label-svg"),
        });
        deformedById.set(id,item);
      }
      // A culled arrow must never be silently left behind during drag.
      if(deformed.length!==plan.deformed.size)return false;
      preview={gesture:g,selected,linked,elements,liveBases,deformed,deformedById,dx:0,dy:0};
      compositorDrag.current=preview;
    }
    preview.dx=dx;preview.dy=dy;
    paintBoardDragTranslation(preview.elements,fastPanSelection.current,
      dx,dy,g.view.zoom);
    for(const target of preview.deformed)
      paintBoardDeformedConnector(target,preview.selected,dx,dy);
    if(preview.liveBases.length){
      workChannel.current?.publishTransform(preview.liveBases.map(pose=>{
        const attached=preview.deformedById.get(pose.id);
        if(!attached)return {...pose,x:pose.x+dx,y:pose.y+dy};
        // Match the exact normalized arrow geometry in the durable document.
        const {start,end}=connectorDragEndpoints(attached,preview.selected,dx,dy);
        const updated=connectorItemFromPoints(
          {x:attached.x+start.x,y:attached.y+start.y},
          {x:attached.x+end.x,y:attached.y+end.y},
          attached.connectorStyle??"arrow",attached.color??"#5355c9",
          attached.weight??3,attached.id,attached.connectorRouting??"straight",
          attached.connectorStartBinding,attached.connectorEndBinding,attached.text,
          attached.arrowHeadStyle??"triangle",attached.arrowHeadSize??8,
        );
        return toBoardObjectPose(updated,pose.origin);
      }));
    }
    return true;
  };
  const paintCompositorRotation=(g:Gesture,base:Item,rotation:number):boolean=>{
    let preview=compositorRotation.current;
    if(preview?.gesture!==g){
      if(g.ids.length!==1||g.ids[0]!==base.id||
        !canCompositeBoardRotation(g.before,base.id))return false;
      const element=Array.from(fastPanWorld.current?.querySelectorAll<HTMLElement>(
        ".board-object[data-object]")??[]).find(el=>el.dataset.object===base.id);
      const outline=Array.from(fastPanSelection.current?.querySelectorAll<HTMLElement>(
        ".screen-transform-overlay[data-object]")??[]).find(el=>el.dataset.object===base.id);
      const origin=getGestureOrigins(g).get(base.id);
      if(!element||!outline||!origin)return false;
      preview={gesture:g,id:base.id,base,element,outline,origin,rotation};
      compositorRotation.current=preview;
    }
    preview.rotation=rotation;
    // CSS individual rotate composes with the board-object's existing
    // transform, without traversing/rendering its large embedded lesson.
    const delta=rotation-(preview.base.rotation??0);
    paintBoardRotationPreview(preview.element,preview.outline,delta);
    workChannel.current?.publishTransform([
      toBoardObjectPose({...preview.base,rotation},preview.origin)
    ]);
    return true;
  };
  const paintCompositorGroupRotation=(g:Gesture,delta:number):boolean=>{
    let preview=compositorGroupRotation.current;
    if(preview?.gesture!==g){
      if(!g.transformItems||!g.transformBounds)return false;
      const selected=new Set(g.ids);
      if(!canCompositeGroupRotation(g.before,selected))return false;
      const elementById=new Map<string,HTMLElement>();
      for(const el of fastPanWorld.current?.querySelectorAll<HTMLElement>(
        ".board-object[data-object]")??[]){
        const id=el.dataset.object;
        if(id&&selected.has(id))elementById.set(id,el);
      }
      const frame=fastPanSelection.current?.querySelector<HTMLElement>(
        ".screen-transform-overlay.screen-transform-group");
      if(!frame||elementById.size!==selected.size)return false;
      const targets:GroupRotationTarget<Item>[]=[];
      for(const base of g.transformItems){
        const element=elementById.get(base.id);
        if(!element)return false;
        targets.push({base,element});
      }
      getGestureOrigins(g);
      preview={
        gesture:g,targets,frame,bounds:g.transformBounds,
        poses:g.transformItems,delta:0,
      };
      compositorGroupRotation.current=preview;
    }
    preview.delta=delta;
    preview.poses=rotatedGroupItems(
      preview.targets.map(target=>target.base),preview.bounds,delta);
    paintGroupRotationFrame(
      preview.targets,preview.poses,delta,preview.frame,g.view);
    const origins=getGestureOrigins(g);
    const poses=preview.poses.map(item=>
      toBoardObjectPose(item,origins.get(item.id)!));
    workChannel.current?.publishTransform(poses);
    return true;
  };
  const paintCompositorResize=(g:Gesture,poses:Item[]):boolean=>{
    let preview=compositorResize.current;
    if(preview?.gesture!==g){
      const selected=new Set(g.ids);
      if(poses.length!==selected.size||
        !canCompositeBoardResize(g.before,selected))return false;
      const byId=new Map<string,HTMLElement>();
      for(const el of fastPanWorld.current?.querySelectorAll<HTMLElement>(
        ".board-object[data-object]")??[]){
        const id=el.dataset.object;
        if(id&&selected.has(id))byId.set(id,el);
      }
      if(byId.size!==selected.size)return false;
      const frame=g.transformItems
        ?fastPanSelection.current?.querySelector<HTMLElement>(
          ".screen-transform-overlay.screen-transform-group")
        :Array.from(fastPanSelection.current?.querySelectorAll<HTMLElement>(
          ".screen-transform-overlay[data-object]")??[]).find(
            el=>el.dataset.object===g.ids[0]);
      if(!frame)return false;
      const targets:ResizePreviewTarget<Item>[]=[];
      for(const pose of poses){
        const base=g.transformItems?.find(item=>item.id===pose.id)
          ??(g.transformItem?.id===pose.id?g.transformItem:undefined);
        const element=byId.get(pose.id);
        if(!base||!element)return false;
        targets.push({base,element});
      }
      getGestureOrigins(g);
      preview={gesture:g,targets,frame,poses};
      compositorResize.current=preview;
    }
    preview.poses=poses;
    paintBoardResizePreview(preview.targets,poses,preview.frame,g.view);
    const origins=getGestureOrigins(g);
    workChannel.current?.publishTransform(poses.map(item=>
      toBoardObjectPose(item,origins.get(item.id)!)));
    return true;
  };
  const move = (e: PE<HTMLElement>) => {
    const g = gesture.current;
    if (!g || e.pointerId !== g.pointer) return;

    const p = local(e.clientX, e.clientY);
    const dx = p.x - g.start.x,
      dy = p.y - g.start.y;
    // Pointer-up samples the position once more. A tap or a return to
    // the origin must not resize a thin stroke to the minimum box, consume
    // a journal generation or block the next keyboard command.

    if(g.mode==="marquee"){
      const now=world(p);
      g.path=[now];
      setMarqueeRect(Math.hypot(dx,dy)>4?normalizeSelectionRect(g.start,p):null);
      return;
    }
    if ((g.mode === "drag" || g.mode === "hand-smart") && !g.dragging) {
      if (Math.hypot(dx, dy) < 5) return;
      g.dragging = true;
      board.current?.setPointerCapture(e.pointerId);
      if (g.mode === "hand-smart" && !g.handMoveSelection) setPanning(true);
    }
    if (g.mode === "hand-smart") {
      if (!g.dragging) return;
      if (g.handMoveSelection && g.ids.length) {
        const worldDx=dx/g.view.zoom, worldDy=dy/g.view.zoom;

        if(!paintCompositorDrag(g,worldDx,worldDy))
          display(g.before.map(item=>g.ids.includes(item.id)?{...item,x:item.x+worldDx,y:item.y+worldDy}:item));
      } else {
        // A navigation frame must not mutate React state.
        scheduleViewerPan({...g.view,x:g.view.x+dx,y:g.view.y+dy});
      }
    } else if (g.mode === "pan") {
      scheduleViewerPan({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
    } else if (g.mode === "drag") {
      let worldDx = dx / g.view.zoom;
      let worldDy = dy / g.view.zoom;
      let cache=dragSnapCache.current.get(g);
      if(!cache){
        const selected=new Set(g.ids);
        cache={
          selected,
          moving:boundsOf(g.before.filter(item=>selected.has(item.id))),
          snapIndex:buildBoardDragSnapIndex(g.before.filter(item=>!item.hidden&&!selected.has(item.id))),
        };
        dragSnapCache.current.set(g,cache);
      }
      if (snapEnabled && !e.altKey) {
        if (cache.moving) {
          const snapped = snapBoardDrag(cache.moving,cache.snapIndex,worldDx,worldDy,7/g.view.zoom);
          worldDx = snapped.dx;
          worldDy = snapped.dy;
            // The visible board grid is 24 world pixels. Prefer a nearby
            // object alignment; otherwise use the closest grid intersection.
            if(visibleBoardBackground.mode!=="plain"){
              if(snapped.guides.x===undefined){
                const x=cache.moving.x+worldDx,n=Math.round(x/24)*24;
                if(Math.abs(n-x)<=7/g.view.zoom){worldDx+=n-x;snapped.guides.x=n;}
              }
              if(snapped.guides.y===undefined){
                const y=cache.moving.y+worldDy,n=Math.round(y/24)*24;
                if(Math.abs(n-y)<=7/g.view.zoom){worldDy+=n-y;snapped.guides.y=n;}
              }
            }
          setDragGuides(snapped.guides);
        }
      } else {
        clearGuides();
      }

      if(!paintCompositorDrag(g,worldDx,worldDy))
        display(
          g.before.map((item) =>
            cache.selected.has(item.id)
              ? {...item,x:item.x+worldDx,y:item.y+worldDy}
              : item,
          ),
        );
    } else if (g.mode === "connector-end" && g.handle && g.transformItem?.kind === "connector") {
      clearGuides();
      const base = g.transformItem;
      const baseStart = { x: base.x + (base.connectorStart?.x ?? 0), y: base.y + (base.connectorStart?.y ?? 0) };
      const baseEnd = { x: base.x + (base.connectorEnd?.x ?? base.width), y: base.y + (base.connectorEnd?.y ?? base.height) };
      const raw = world(p);
      const magnetic = connectorAnchor(raw,(g.before),18/g.view.zoom,base.id);
      const moving = magnetic?.point ?? raw;
      const startPoint = g.handle === "start" ? moving : baseStart;
      const endPoint = g.handle === "end" ? moving : baseEnd;
      const startBinding = g.handle === "start" ? magnetic?.binding : base.connectorStartBinding;
      const endBinding = g.handle === "end" ? magnetic?.binding : base.connectorEndBinding;
      const nextConnector=rebuildBoardConnector(base,startPoint,endPoint,startBinding,endBinding);

      display(g.before.map((item) => item.id === base.id ? nextConnector : item));
    } else if (g.mode === "resize" && g.handle) {
      clearGuides();
      const wx = dx / g.view.zoom, wy = dy / g.view.zoom;
      if (g.transformItems && g.transformBounds) {
        const baseBounds = g.transformBounds;
        const nextBounds = g.transformItems.some(item=>item.kind==="image")
          ?resizedImageRect(baseBounds,g.handle,wx,wy)
          :resizedRect(baseBounds, g.handle, wx, wy, 80, 60, e.shiftKey);
        const sx = nextBounds.width / Math.max(1, baseBounds.width);
        const sy = nextBounds.height / Math.max(1, baseBounds.height);
        const resized=g.transformItems.map(base=>fitItemToRect(base,{
          x:nextBounds.x+(base.x-baseBounds.x)*sx,
          y:nextBounds.y+(base.y-baseBounds.y)*sy,
          width:Math.max(base.kind==="image"?0.001:8,base.width*sx),
          height:Math.max(base.kind==="image"?0.001:8,base.height*sy),
        },false,g.handle));

        if(!paintCompositorResize(g,resized)){
          const byId=new Map(resized.map(item=>[item.id,item] as const));
          display(g.before.map(item=>byId.get(item.id)??item));
        }
      } else if (g.transformItem) {
        const base = g.transformItem;
        const minW = base.kind === "text" ? 100 : base.kind === "frame" ? 180 : base.kind === "comment" ? 180 : base.kind === "table" ? 220 : base.kind === "formula" ? 160 : base.kind === "checklist" ? 220 : base.kind === "quiz" ? 260 : base.kind === "flashcard" ? 220 : base.kind === "cover" ? 180 : base.kind === "connector" ? 24 : base.points ? 12 : 60;
        const minH = base.kind === "text" ? 44 : base.kind === "frame" ? 120 : base.kind === "comment" ? 96 : base.kind === "table" ? 120 : base.kind === "formula" ? 64 : base.kind === "checklist" ? 140 : base.kind === "quiz" ? 190 : base.kind === "flashcard" ? 150 : base.kind === "cover" ? 90 : base.kind === "connector" ? 24 : base.points ? 12 : 60;
        // Resize handles rotate with the object: convert screen drag into its
        // local axes. Without this a 90°/180° object resizes in reverse on touch.
        const radians=-(base.rotation??0)*Math.PI/180;
        const localWx=wx*Math.cos(radians)-wy*Math.sin(radians);
        const localWy=wx*Math.sin(radians)+wy*Math.cos(radians);
        const localRect = base.kind==="image"
          ?resizedImageRect(base,g.handle,localWx,localWy,g.imageAspect)
          :resizedRect(base, g.handle, localWx, localWy, minW, minH, e.shiftKey);
        const rect = preserveRotatedAnchor(base,localRect,base.rotation??0);

        const resized=fitItemToRect(base,rect,true,g.handle);
        if(!paintCompositorResize(g,[resized]))
          display(g.before.map(item=>item.id===base.id?resized:item));
      }
    } else if (g.mode === "rotate") {
      clearGuides();
      const now = world(p);
      const startWorld = world(g.start);
      if (g.transformItems && g.transformBounds) {
        const bounds = g.transformBounds;
        const cx = bounds.x + bounds.width / 2, cy = bounds.y + bounds.height / 2;
        const a0 = Math.atan2(startWorld.y - cy, startWorld.x - cx);
        const a1 = Math.atan2(now.y - cy, now.x - cx);
        let delta = (a1 - a0) * 180 / Math.PI;
        if (e.shiftKey) delta = Math.round(delta / 90) * 90;

        if(!paintCompositorGroupRotation(g,delta)){
          const byId=new Map(rotatedGroupItems(
            g.transformItems,g.transformBounds,delta).map(item=>[item.id,item] as const));
          display(g.before.map(item=>byId.get(item.id)??item));
        }
      } else if (g.transformItem) {
        const base = g.transformItem;
        const cx = base.x + base.width / 2, cy = base.y + base.height / 2;
        const a0 = Math.atan2(startWorld.y - cy, startWorld.x - cx);
        const a1 = Math.atan2(now.y - cy, now.x - cx);
        let rotation = (base.rotation ?? 0) + (a1 - a0) * 180 / Math.PI;
        if (e.shiftKey) rotation = Math.round(rotation / 90) * 90;

        if(!paintCompositorRotation(g,base,rotation))
          display(g.before.map((item) => item.id === base.id ? { ...item, rotation } : item));
      }
    } else if (g.mode === "connector") {
      const raw = world(p);
      const magnetic = connectorAnchor(raw,(g.before),18/g.view.zoom);
      const point = magnetic?.point ?? snappedConnectorEnd(g.path[0], raw, e.shiftKey);
      g.connectorEndBinding = magnetic?.binding;
      g.path = [g.path[0], point];
      scheduleGesturePaint();
    } else {
      if(g.mode==="draw"&&g.inkInterrupted)return;
      const point = world(p),
        last = g.path[g.path.length - 1];
      // Keep coalesced stylus/touch samples, not just the last sample in a
      // browser pointermove. Draw at refresh rate without corner-cutting.
      if(g.mode==="draw"&&g.ink){
        const samples=e.nativeEvent?.getCoalescedEvents?.()??[];
        const rect=board.current?.getBoundingClientRect();
        let added=false;
        const append=(candidate:Point)=>{
          const previous=g.path[g.path.length-1];
          if(Math.hypot(candidate.x-previous.x,candidate.y-previous.y)*g.view.zoom<.35)return;
          g.path.push(candidate);added=true;
          if(motion.online&&!adminHidden)motion.send(candidate,g.ink?.kind==="marker"?2:1);
        };
        if(rect)for(const sample of samples)append(world({x:sample.clientX-rect.left,y:sample.clientY-rect.top}));
        append(point);
        if(added)scheduleDurableInkPaint();
        return;
      }
      if(Math.hypot(point.x-last.x,point.y-last.y)*g.view.zoom<3)return;
      g.path.push(point);
      scheduleGesturePaint();
    }
  };
  const moveObjectFrame=(e:PE<HTMLElement>)=>{
    const active=gesture.current;
    if(!active||!["drag","resize","rotate","connector-end"].includes(active.mode)&&
      !(active.mode==="hand-smart"&&active.handMoveSelection)){
      move(e);return;
    }
    // Capture the pointer as soon as a drag crosses its five-pixel threshold.
    // Subsequent moves are coalesced, not the initial mouse interaction.
    if((active.mode==="drag"||active.mode==="hand-smart")&&!active.dragging){move(e);return;}
    pendingObjectTransform.current={
      pointerId:e.pointerId,clientX:e.clientX,clientY:e.clientY,
      altKey:e.altKey,shiftKey:e.shiftKey
    };
    if(objectTransformFrame.current!==null)return;
    objectTransformFrame.current=requestAnimationFrame(()=>{
      objectTransformFrame.current=null;
      const latest=pendingObjectTransform.current;
      pendingObjectTransform.current=null;
      if(latest&&gesture.current?.pointer===latest.pointerId)
        flushSync(()=>move(latest as PE<HTMLElement>));
    });
  };

  useLayoutEffect(() => {
    const keyDown = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (
        target?.closest(".board-ai-panel,.board-ai-resize-handle") ||
        editing ||
        target?.closest(
          'input,textarea,select,[contenteditable="true"],[role="textbox"]',
        ) ||
        document.activeElement?.matches(
          'input,textarea,select,[contenteditable="true"]',
        ) ||
        e.isComposing
      )
        return;
      if (e.code === "Escape") {
        if (presentation && !publicPresentation) { setPresentation(false); setPresentationTimerRunning(false); setPresentationLaser(false); setPresentationLaserPos(null); setPresentationSpotlight(false); setPresentationSpotlightPos(null); setPresentationBlackout(false); return; }
        if (frameNotesEditorId) { setFrameNotesEditorId(null); setFrameNotesDraft(""); return; }
        if (imageCropEditorId) { setImageCropEditorId(null); return; }
        if (formulaEditorId) { closeFormulaEditor(); return; }
        if (checklistEditorId) { saveChecklistEditor(); return; }
        if (quizEditorId) { saveQuizEditor(); return; }
        if (flashcardEditorId) { saveFlashcardEditor(); return; }
        if (tableEditorId) { saveTableEditor(); return; }
        if (commandPaletteOpen) { setCommandPaletteOpen(false); setCommandPaletteQuery(""); setCommandPaletteIndex(0); return; }
        if (shortcutsOpen) { setShortcutsOpen(false); return; }
        if (templatesOpen) { setTemplatesOpen(false); return; }
        if (searchOpen) { setSearchOpen(false); setSearchQuery(""); return; }
        if (contextMenu) {
          setContextMenu(null);
          return;
        }
        end(true);
        setSelected([]);
        return;
      }
      if (presentation && (e.code === "ArrowRight" || e.code === "PageDown")) { e.preventDefault(); stepPresentation(1); return; }
      if (presentation && (e.code === "ArrowLeft" || e.code === "PageUp")) { e.preventDefault(); stepPresentation(-1); return; }
      if (presentation && e.code === "Home") { e.preventDefault(); showPresentationFrame(0); return; }
      if (presentation && e.code === "End") { e.preventDefault(); showPresentationFrame(Math.max(0, presentationFrames.length - 1)); return; }
      if (presentation && !publicPresentation && e.code === "KeyL") { e.preventDefault(); setPresentationLaser((value) => !value); setPresentationSpotlight(false); return; }
      if (presentation && !publicPresentation && e.code === "KeyO") { e.preventDefault(); setPresentationSpotlight((value) => !value); setPresentationLaser(false); return; }
      if (presentation && !publicPresentation && e.code === "BracketLeft") { e.preventDefault(); setPresentationSpotlightRadius((value) => Math.max(80, value - 20)); return; }
      if (presentation && !publicPresentation && e.code === "BracketRight") { e.preventDefault(); setPresentationSpotlightRadius((value) => Math.min(360, value + 20)); return; }
      if (presentation && !publicPresentation && e.code === "KeyT") { e.preventDefault(); setPresentationTimerMode((mode) => mode === "elapsed" ? "countdown" : "elapsed"); return; }
      if (presentation && !publicPresentation && e.code === "KeyP") { e.preventDefault(); setPresentationTimerRunning((value) => !value); return; }
      if (presentation && !publicPresentation && e.code === "KeyB") { e.preventDefault(); setPresentationBlackout((value) => !value); return; }
      if (presentation && !publicPresentation && e.code === "KeyR") { e.preventDefault(); resetPresentationInteractions(); return; }
      if (presentation) return;
      if(!canEdit){
        const mod=e.ctrlKey||e.metaKey;
        if(mod&&e.code==="Digit0"){e.preventDefault();setView({x:0,y:0,zoom:1});}
        else if(mod&&e.code==="KeyF"){e.preventDefault();setSearchOpen(true);setSearchQuery("");}
        return;
      }
      if (gesture.current) return;
      if ((e.code === "Enter" || e.code === "F2") && selected.length === 1) {
        const item = itemsRef.current.find((i) => i.id === selected[0]);
        if (item && !item.locked && (item.kind === "text" || item.kind === "frame" || item.kind === "comment" || item.kind === "formula" || item.kind === "table" || item.kind === "checklist" || item.kind === "quiz" || item.kind === "flashcard" || item.kind === "cover" || item.kind === "linkmedia")) {
          e.preventDefault();
          if (item.kind === "table") openTableEditor(item); else if (item.kind === "formula") openFormulaEditor(item); else if (item.kind === "checklist") openChecklistEditor(item); else if (item.kind === "quiz") openQuizEditor(item); else if (item.kind === "flashcard") openFlashcardEditor(item); else if (item.kind === "linkmedia") openLinkMediaEditor(item); else startEdit(item);
          return;
        }
      }
      if (e.code === "Space") {
        e.preventDefault();
        setSpace(true);
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === "KeyK") { e.preventDefault(); setCommandPaletteOpen((value) => !value); setCommandPaletteQuery(""); setCommandPaletteIndex(0); return; }
      if (mod && e.code === "KeyZ") {
        e.preventDefault();
        undo(e.shiftKey ? 1 : -1);
        return;
      }
      if (mod && e.code === "KeyY") {
        e.preventDefault();
        undo(1);
        return;
      }
      if (e.code === "F1") {
        e.preventDefault();
        setShortcutsOpen((value) => !value);
        return;
      }
      if (mod && e.code === "KeyF") {
        e.preventDefault();
        setSearchOpen(true);
        setSearchQuery("");

        return;
      }
      if (mod && e.code === "KeyA") {
        e.preventDefault();
        setSelected(itemsRef.current.filter((i) => !i.hidden).map((i) => i.id));
        return;
      }
      if (mod && e.code === "Digit0") {
        e.preventDefault();
        setView({ x: 0, y: 0, zoom: 1 });
        return;
      }
      if (mod && e.shiftKey && e.code === "KeyE") {
        e.preventDefault();
        void exportItemsToPng(selected.length ? "selection" : "all");
        return;
      }
      if (mod && e.code === "KeyC" && selected.length) {
        e.preventDefault();
        copySelected();
        return;
      }
      if (mod && e.code === "KeyV" && clipboard.current.length) {
        e.preventDefault();
        pasteClipboard();
        return;
      }
      if (mod && e.code === "KeyG" && selected.length) {
        e.preventDefault();
        if (e.shiftKey) ungroupSelected();
        else groupSelected();
        return;
      }
      if (mod && (e.code === "BracketRight" || e.code === "BracketLeft") && selected.length) {
        e.preventDefault();
        const front = e.code === "BracketRight";
        if (e.shiftKey) moveLayer(front);
        else moveLayerStep(front);
        return;
      }
      if (mod && e.code === "KeyD" && selected.length) {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (e.altKey && (e.code === "ArrowLeft" || e.code === "ArrowRight") && selected.length) {
        e.preventDefault();
        rotateSelected(e.code === "ArrowLeft" ? -90 : 90);
        return;
      }
      if (["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(e.code) && selected.length) {
        e.preventDefault();
        // Placement is allowed for every unlocked lesson object, including
        // teacher-built assignments. The commit guard still protects content.
        if (!canEdit || selectionLocked || selected.some(id=>!canTransformBoardObject(itemsRef.current.find(item=>item.id===id)))) return;
        const step=e.shiftKey?10:1;
        const dx=e.code==="ArrowLeft"?-step:e.code==="ArrowRight"?step:0;
        const dy=e.code==="ArrowUp"?-step:e.code==="ArrowDown"?step:0;

        commit(itemsRef.current.map(i=>selected.includes(i.id)?{...i,x:i.x+dx,y:i.y+dy}:i));
        return;
      }
      if ((e.code === "Delete" || e.code === "Backspace") && selected.length) {
        // The lab contains separately editable vessels and apparatus. A
        // keyboard Delete must never erase the entire laboratory because
        // the board-level wrapper is selected. The lab surface handles its
        // own selected part; deleting the whole lab remains an explicit
        // action in the outer object toolbar.
        const containsLab=itemsRef.current.some(item=>selected.includes(item.id)&&
          item.graphFigureId==="chem-experiment-free"&&!!item.scienceLabBench);
        if(containsLab){
          e.preventDefault();e.stopPropagation();
          setNotice("Удаляйте выбранный сосуд или прибор. Всю лабораторию можно удалить через меню объекта.");
          return;
        }
        e.preventDefault();
        deleteSelected();
        return;
      }
      if (!mod && !e.altKey && keyTools[e.code]) {
        // A held drawing gesture owns its tool until pointer release.
        if(gesture.current || eraserSession.current || e.repeat)return;
        e.preventDefault();
        const shortcutTool=keyTools[e.code];
        if(!toolAllowedForRole(shortcutTool)){
          setNotice(canEdit?"Этот инструмент доступен преподавателю":"Эта доска открыта только для просмотра");
          return;
        }
        setTool(shortcutTool);
      }
    };
    const keyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpace(false);
    };
    const blur = () => {
      setSpace(false);
      end(true);
    };
    const pointerUp = () => {
      if (gesture.current) end();
    };
    const pointerCancel = () => {
      if (gesture.current) end(true);
    };
    const closeContextMenu = (event: PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("[data-context-menu]")) setContextMenu(null);
    };
    const pasteFromSystem = (event: ClipboardEvent) => {
      if(!canEdit)return;
      const target = event.target instanceof Element ? event.target : null;
      if (editing || target?.closest('.board-ai-panel,.board-ai-resize-handle,input,textarea,select,[contenteditable="true"]')) return;
      const clipboardData = event.clipboardData;
      if (!clipboardData) return;
      const imageFiles = Array.from(clipboardData.files).filter((file) => file.type.startsWith("image/"));
      if (imageFiles.length) {
        event.preventDefault();
        void (async () => {
          try {
            for (let i = 0; i < imageFiles.length; i++) await addMediaFile(imageFiles[i], undefined, i * 24);
            setNotice(imageFiles.length === 1 ? "Изображение вставлено из буфера обмена" : `Вставлено изображений: ${imageFiles.length}`);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : "Не удалось вставить изображение");
          }
        })();
        return;
      }
      const pastedText = clipboardData.getData("text/plain");
      if (!pastedText.trim() || clipboard.current.length) return;
      event.preventDefault();
      const rect = board.current?.getBoundingClientRect();
      if (!rect) return;
      const center = world({ x: rect.width / 2, y: rect.height / 2 });
      const text = pastedText.slice(0, 20000);
      const item: Item = {
        id: createId(), kind: "text", x: center.x - 170, y: center.y - 60, width: 340, height: 120, text, fontSize: 20,
      };
      commit([...itemsRef.current, item]);

      setSelected([item.id]);
      setTool("select");
      setNotice("Текст вставлен на доску");
    };
    globalHandlersRef.current = { keyDown, keyUp, blur, pointerUp, pointerCancel, closeContextMenu, pasteFromSystem };
  });

  // Attach global listeners once. The ref above always points at handlers from the
  // latest render, so keyboard/paste behavior stays fresh without tearing down and
  // rebuilding seven window listeners on every cursor/timer/UI render.
  useEffect(() => {
    const keyDown = (event:KeyboardEvent) => globalHandlersRef.current?.keyDown(event);
    const keyUp = (event:KeyboardEvent) => globalHandlersRef.current?.keyUp(event);
    const blur = () => globalHandlersRef.current?.blur();
    const pointerUp = () => globalHandlersRef.current?.pointerUp();
    const pointerCancel = () => globalHandlersRef.current?.pointerCancel();
    const closeContextMenu = (event:PointerEvent) => globalHandlersRef.current?.closeContextMenu(event);
    const pasteFromSystem = (event:ClipboardEvent) => globalHandlersRef.current?.pasteFromSystem(event);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("pointerdown", closeContextMenu);
    window.addEventListener("pointercancel", pointerCancel);
    window.addEventListener("paste", pasteFromSystem);
    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("blur", blur);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("pointerdown", closeContextMenu);
      window.removeEventListener("pointercancel", pointerCancel);
      window.removeEventListener("paste", pasteFromSystem);
    };
  }, []);

  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item] as const)), [items]);
  const selectedIds = useMemo(() => new Set(selected), [selected]);
  useEffect(()=>{
    if(graphPointEditId&&(!selectedIds.has(graphPointEditId)||tool!=="select"||!!graphEditorId))setGraphPointEditId(null);
  },[graphPointEditId,selectedIds,tool,graphEditorId]);
  const selectedItems = useMemo(() => selected.map((id) => itemById.get(id)).filter((item): item is Item => Boolean(item)), [selected, itemById]);
  const singleSelected = selectedItems.length === 1 ? selectedItems[0] : null;
  const selectedPdfAssetId=singleSelected?.kind==="pdf"?singleSelected.assetId:undefined;
  const [pdfPageInfo,setPdfPageInfo]=useState<{assetId:string;count:number|null}|null>(null);
  const pdfPageCount=selectedPdfAssetId&&pdfPageInfo?.assetId===selectedPdfAssetId?pdfPageInfo.count:null;
  useEffect(()=>{
    if(!selectedPdfAssetId)return;
    let active=true;
    void (async()=>{
      try{
        const blob=await readBoardAsset(selectedPdfAssetId);
        if(!blob)throw new Error("PDF недоступен");
        const {getPdfPageCount}=await import("./pdfPagination");
        const count=await getPdfPageCount(blob);
        if(active)setPdfPageInfo({assetId:selectedPdfAssetId,count});
      }catch{if(active)setPdfPageInfo({assetId:selectedPdfAssetId,count:null});}
    })();
    return()=>{active=false};
  },[selectedPdfAssetId,boardSummary.id,rollbackEditor]);
  const selectionBounds = useMemo(() => boundsOf(selectedItems), [selectedItems]);
  const selectionLocked = useMemo(() => selectedItems.some((item) => isLockableBoardItem(item)&&item.locked), [selectedItems]);
  const selectionHasGroup = useMemo(() => selectedItems.some((item) => item.groupId), [selectedItems]);
  const selectionScreenBounds = selectionBounds ? {
    left: selectionBounds.x * view.zoom + view.x,
    top: selectionBounds.y * view.zoom + view.y,
    width: selectionBounds.width * view.zoom,
    height: selectionBounds.height * view.zoom,
  } : null;
  // Keep the handle hit targets outside the centre of thin selections.
  // Only the screen overlay expands. Geometry still uses the real bounds.
  const transformOverlay=(selectionScreenBounds);
  useLayoutEffect(()=>{
    const toolbar=selectionToolbarRef.current, host=board.current;
    if(!toolbar||!host)return;
    const measure=()=>{
      const next={width:toolbar.offsetWidth,height:toolbar.offsetHeight,boardWidth:host.clientWidth,boardHeight:host.clientHeight};
      setSelectionToolbarSize(old=>Object.keys(next).every(key=>old[key as keyof typeof old]===next[key as keyof typeof next])?old:next);
    };
    measure();
    const observer=new ResizeObserver(measure);
    observer.observe(toolbar);observer.observe(host);
    return ()=>observer.disconnect();
  },[selected.length,objectEditorOpen,boardAiOpen]);
  const selectionToolbarTop = selectionScreenBounds
    ? (() => {
        const boardHeight=selectionToolbarSize.boardHeight||board.current?.clientHeight||window.innerHeight;
        const height=selectionToolbarSize.height||48;
        const below=selectionScreenBounds.top+selectionScreenBounds.height+12;
        const above=selectionScreenBounds.top-height-12;
        return Math.max(8,Math.min(boardHeight-height-8,below+height>boardHeight-8?above:below));
      })()
    : 0;
  const selectionToolbarLeft = selectionScreenBounds
    ? (() => {
        const rightRail=lectrisPanelLayout.toolbarSide==="right";
        const half=selectionToolbarSize.width/2;
        const available=selectionToolbarSize.boardWidth||board.current?.clientWidth||window.innerWidth;
        return Math.max((rightRail?12:84)+half,Math.min(available-(rightRail?84:12)-half,selectionScreenBounds.left+selectionScreenBounds.width/2));
      })()
    : 0;

  const lectrisPatchSelected = (patch: Partial<Item>) => {
    if (!canEdit || !singleSelected) return;
    if (patch.locked!==undefined&&!canChangeObjectLocks) return;
    if (isStudent && structurallyLockedForStudent(singleSelected)) return;
    if (singleSelected.locked && patch.locked !== false) return;
    if(singleSelected.kind==="pdf"&&patch.pdfPage!==undefined){setPdfPage(singleSelected,patch.pdfPage);return;}
    if(singleSelected.kind==="image"&&(patch.width!==undefined||patch.height!==undefined)){
      const ratio=imageAspect(singleSelected);
      patch=patch.width!==undefined?{...patch,height:patch.width/ratio}:{...patch,width:patch.height!*ratio};
    }
    commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,...patch}:item));
  };
  const lectrisEditSelected = () => {
    const contourWorksheet=singleSelected?.graphFigureId==="contour-atlas";
    setLectrisInspectorOpen(false);
    if (!singleSelected || !canEdit || (singleSelected.locked&&!contourWorksheet) || (isStudent && structurallyLockedForStudent(singleSelected)&&!contourWorksheet)) return;
    if(singleSelected.kind==="fraction"&&!canEditFractionDefinition(singleSelected)){setNotice("Редактирование дроби доступно преподавателю или её автору");return;}
    if(isStudent&&!isBoardOwner&&["table","formula"].includes(singleSelected.kind)){setNotice("Редактирование учебного материала доступно преподавателю");return;}
    switch (singleSelected.kind) {
      case "text": case "frame": case "comment": startEdit(singleSelected); break;
      case "formula": openFormulaEditor(singleSelected); break;
      case "graph": openGraphEditor(singleSelected); break;
      case "fraction": openFractionEditor(singleSelected); break;
      case "table": openTableEditor(singleSelected); break;
      case "checklist": openChecklistEditor(singleSelected); break;
      case "quiz": openQuizEditor(singleSelected); break;
      case "flashcard": openFlashcardEditor(singleSelected); break;
      case "linkmedia": openLinkMediaEditor(singleSelected); break;
      case "image": if(canCropImage(singleSelected))setImageCropEditorId(singleSelected.id); break;
      default: break;
    }
  };
  const selectionToolbarPointerDown=(event:React.PointerEvent<HTMLDivElement>)=>{
    event.stopPropagation();
  };
  const selectionToolbarClick=(event:React.MouseEvent<HTMLDivElement>)=>{
    event.stopPropagation();
  };

  const selectedConnectorEndpoints = singleSelected?.kind === "connector" && singleSelected.connectorStart && singleSelected.connectorEnd ? {
    start: { x: (singleSelected.x + singleSelected.connectorStart.x) * view.zoom + view.x, y: (singleSelected.y + singleSelected.connectorStart.y) * view.zoom + view.y },
    end: { x: (singleSelected.x + singleSelected.connectorEnd.x) * view.zoom + view.x, y: (singleSelected.y + singleSelected.connectorEnd.y) * view.zoom + view.y },
  } : null;

  const expandedIdsForFrameSelection = (ids: string[]) => {
    const expanded = new Set(ids);
    for (const id of ids) {
      const frame = itemsRef.current.find((item) => item.id === id && item.kind === "frame");
      if (!frame) continue;
      for (const item of containedByFrame(frame, itemsRef.current)) expanded.add(item.id);
    }
    return [...expanded];
  };

  const exportItemsToPng = async (scope: "all" | "selection" | "frame", frameId?: string) => {
    try {
      const frameForExport = scope === "frame" ? itemsRef.current.find((item) => item.kind === "frame" && item.id === (frameId ?? singleSelected?.id)) : undefined;
      const idsForScope = scope === "frame" && frameForExport
        ? expandedIdsForFrameSelection([frameForExport.id])
        : scope === "selection" ? expandedIdsForFrameSelection(selected) : [];
      const exportIds = scope === "all" ? null : new Set(idsForScope);
      const source = itemsRef.current.filter((item) => !item.hidden && (!exportIds || exportIds.has(item.id)));
      const bounds = visualBoundsOf(source);
      if (!bounds) { setNotice(scope === "all" ? "Доска пока пустая" : scope === "frame" ? "Сначала выберите фрейм" : "Сначала выберите объекты"); return; }
      setNotice("Готовим PNG…");
      const pad = 48;
      const rawWidth = Math.max(1, bounds.width + pad * 2);
      const rawHeight = Math.max(1, bounds.height + pad * 2);
      const scale = Math.max(.35, Math.min(2, 4096 / Math.max(rawWidth, rawHeight)));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(rawWidth * scale));
      canvas.height = Math.max(1, Math.round(rawHeight * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas недоступен");
      ctx.scale(scale, scale);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, rawWidth, rawHeight);
      ctx.translate(-bounds.x + pad, -bounds.y + pad);

      const roundedRect = (x: number, y: number, w: number, h: number, r: number) => {
        const rr = Math.min(r, w / 2, h / 2);
        ctx.beginPath();
        ctx.moveTo(x + rr, y); ctx.lineTo(x + w - rr, y); ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
        ctx.lineTo(x + w, y + h - rr); ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
        ctx.lineTo(x + rr, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
        ctx.lineTo(x, y + rr); ctx.quadraticCurveTo(x, y, x + rr, y); ctx.closePath();
      };
      const wrapText = (text: string, x: number, y: number, maxWidth: number, lineHeight: number, maxLines = 30) => {
        const paragraphs = text.split(/\n/);
        let lineY = y, count = 0;
        for (const paragraph of paragraphs) {
          const words = paragraph.split(/\s+/).filter(Boolean);
          let line = "";
          for (const word of words) {
            const test = line ? `${line} ${word}` : word;
            if (line && ctx.measureText(test).width > maxWidth) {
              ctx.fillText(line, x, lineY); lineY += lineHeight; count++; line = word;
              if (count >= maxLines) return;
            } else line = test;
          }
          if (line && count < maxLines) { ctx.fillText(line, x, lineY); lineY += lineHeight; count++; }
          if (!words.length) lineY += lineHeight;
          if (count >= maxLines) return;
        }
      };
      const drawArrowHead = (from: Point, to: Point, colorValue: string, size: number) => {
        const angle = Math.atan2(to.y - from.y, to.x - from.x);
        ctx.save(); ctx.translate(to.x, to.y); ctx.rotate(angle); ctx.fillStyle = colorValue;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-size, -size * .48); ctx.lineTo(-size, size * .48); ctx.closePath(); ctx.fill(); ctx.restore();
      };
      const drawConnector = (item: Item) => {
        if (!item.connectorStart || !item.connectorEnd) return;
        const start = { x: item.x + item.connectorStart.x, y: item.y + item.connectorStart.y };
        const end = { x: item.x + item.connectorEnd.x, y: item.y + item.connectorEnd.y };
        const c = item.color ?? "#5355c9";
        const w = item.weight ?? 3;
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.lineCap = "round"; ctx.lineJoin = "round";
        ctx.beginPath(); ctx.moveTo(start.x, start.y);
        if (item.connectorRouting === "elbow") { const mid = (start.x + end.x) / 2; ctx.lineTo(mid, start.y); ctx.lineTo(mid, end.y); ctx.lineTo(end.x, end.y); }
        else ctx.lineTo(end.x, end.y);
        ctx.stroke();
        if (item.connectorStyle !== "line") {
          const endFrom = item.connectorRouting === "elbow" ? { x: (start.x + end.x) / 2, y: end.y } : start;
          drawArrowHead(endFrom, end, c, Math.max(8, w * 3.5));
        }
        if (item.connectorStyle === "double") {
          const startFrom = item.connectorRouting === "elbow" ? { x: (start.x + end.x) / 2, y: start.y } : end;
          drawArrowHead(startFrom, start, c, Math.max(8, w * 3.5));
        }
        if (item.text.trim()) {
          const cx = (start.x + end.x) / 2, cy = (start.y + end.y) / 2;
          ctx.font = "600 13px Arial, sans-serif"; const label = item.text.length > 28 ? item.text.slice(0, 27) + "…" : item.text;
          const tw = Math.min(190, ctx.measureText(label).width + 18);
          ctx.fillStyle = "rgba(255,255,255,.95)"; roundedRect(cx - tw / 2, cy - 13, tw, 26, 8); ctx.fill();
          ctx.fillStyle = "#343741"; ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.fillText(label, cx, cy); ctx.textAlign = "start"; ctx.textBaseline = "alphabetic";
        }
      };
      const loadImage = async (item: Item) => {
        if (!item.assetId) return null;
        const blob = await readBoardAsset(item.assetId);
        if (!blob) return null;
        const url = URL.createObjectURL(blob);
        try {
          return await new Promise<HTMLImageElement | null>((resolve) => {
            const img = new Image();
            img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = url;
          });
        } finally { window.setTimeout(() => URL.revokeObjectURL(url), 0); }
      };

      for (const item of source) {
        if (item.kind === "connector") { drawConnector(item); continue; }
        ctx.save();
        const cx = item.x + item.width / 2, cy = item.y + item.height / 2;
        if (item.rotation) { ctx.translate(cx, cy); ctx.rotate(item.rotation * Math.PI / 180); ctx.translate(-cx, -cy); }
        if (item.kind === "pen" || item.kind === "marker") {
          if (item.points?.length) {
            const paintInk=(target:CanvasRenderingContext2D)=>{
              target.strokeStyle=item.color??"#000";target.fillStyle=target.strokeStyle;
              target.lineWidth=item.weight??3;target.lineCap="round";target.lineJoin="round";
              target.beginPath();item.points!.forEach((pt,index)=>{const x=item.x+pt.x,y=item.y+pt.y;index?target.lineTo(x,y):target.moveTo(x,y)});
              if(item.points!.length===1){const p=item.points![0];target.beginPath();target.arc(item.x+p.x,item.y+p.y,target.lineWidth/2,0,Math.PI*2);target.fill()}
              else target.stroke();
            };
            ctx.globalAlpha=item.kind==="marker"?.32:1;
            if(item.inkMasks?.length){
              // Cut only this stroke, not any other object underneath it.
              const layer=document.createElement("canvas");layer.width=canvas.width;layer.height=canvas.height;
              const brush=layer.getContext("2d");if(!brush)throw Error("Canvas недоступен");
              brush.setTransform(ctx.getTransform());paintInk(brush);
              brush.globalCompositeOperation="destination-out";
              for(const [x,y,u,v,r] of item.inkMasks){
                brush.beginPath();brush.lineWidth=r*2;brush.lineCap="round";
                if(x===u&&y===v){brush.arc(item.x+x,item.y+y,r,0,Math.PI*2);brush.fill()}
                else{brush.moveTo(item.x+x,item.y+y);brush.lineTo(item.x+u,item.y+v);brush.stroke()}
              }
              ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.drawImage(layer,0,0);ctx.restore();
              layer.width=layer.height=0;
            }else paintInk(ctx);
          }
        } else if (item.kind === "frame") {
          ctx.strokeStyle = item.color ?? "#8b8f9a"; ctx.lineWidth = 2; ctx.setLineDash([8, 6]); roundedRect(item.x, item.y, item.width, item.height, 14); ctx.stroke(); ctx.setLineDash([]);
          ctx.font = "700 18px Arial, sans-serif"; ctx.fillStyle = item.color ?? "#525866"; ctx.fillText(item.text || "Без названия", item.x + 16, item.y + 28);
        } else if (item.kind === "comment") {
          ctx.fillStyle = item.resolved ? "#edf8ef" : (item.color ?? "#fff8d6"); roundedRect(item.x, item.y, item.width, item.height, 12); ctx.fill();
          ctx.fillStyle = item.resolved ? "#3f7b50" : "#8a6b22"; ctx.font = "700 12px Arial, sans-serif"; ctx.fillText(item.resolved ? "Решено" : "Комментарий", item.x + 14, item.y + 24);
          ctx.fillStyle = "#30343d"; ctx.font = "14px Arial, sans-serif"; wrapText(item.text, item.x + 14, item.y + 48, Math.max(30, item.width - 28), 19, 8);
        } else if (item.kind === "table") {
          const rows = Math.max(1, item.tableRows ?? 3), cols = Math.max(1, item.tableCols ?? 3);
          const cw = item.width / cols, ch = item.height / rows;
          const tableFont = Math.max(9, Math.min(32, item.fontSize ?? 13));
          const tableHeader = item.tableHeader !== false;
          ctx.fillStyle = "#fff"; ctx.fillRect(item.x, item.y, item.width, item.height);
          ctx.strokeStyle = "#d7dbe4"; ctx.lineWidth = 1; ctx.font = `${tableFont}px Arial, sans-serif`;
          for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
            const x = item.x + c * cw, y = item.y + r * ch;
            if (tableHeader && r === 0) { ctx.fillStyle = "#f2f3f8"; ctx.fillRect(x, y, cw, ch); }
            ctx.strokeRect(x, y, cw, ch);
            ctx.fillStyle = "#30343d"; wrapText(item.tableCells?.[r * cols + c] ?? "", x + 7, y + tableFont + 6, Math.max(12, cw - 14), tableFont * 1.25, Math.max(1, Math.floor(ch / (tableFont * 1.25)) - 1));
          }
        } else if (item.kind === "checklist") {
          const entries = item.checklistItems?.length ? item.checklistItems : ["Новый пункт"];
          const done = item.checklistDone ?? entries.map(() => false);
          const fs = Math.max(10, Math.min(32, item.fontSize ?? 15));
          const accent = item.color ?? "#5355c9";
          ctx.fillStyle = "#fff"; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.fill();
          ctx.strokeStyle = "#e0e3e9"; ctx.lineWidth = 1; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.stroke();
          ctx.fillStyle = "#252733"; ctx.font = `700 ${Math.max(14, fs + 1)}px Arial, sans-serif`; ctx.fillText(item.text || "Чек-лист", item.x + 16, item.y + 28);
          let yy = item.y + 54; ctx.font = `${fs}px Arial, sans-serif`;
          entries.slice(0, 20).forEach((entry, index) => {
            const box = Math.max(12, fs - 1); ctx.strokeStyle = accent; ctx.lineWidth = 1.8; roundedRect(item.x + 16, yy - box + 2, box, box, 3); ctx.stroke();
            if (done[index]) { ctx.fillStyle = accent; roundedRect(item.x + 16, yy - box + 2, box, box, 3); ctx.fill(); ctx.fillStyle = "#fff"; ctx.font = `700 ${Math.max(10, fs - 2)}px Arial`; ctx.fillText("✓", item.x + 18, yy); }
            ctx.fillStyle = done[index] ? "#8a909d" : "#30343d"; ctx.font = `${fs}px Arial, sans-serif`; ctx.fillText((entry || "Пустой пункт").slice(0, 70), item.x + 16 + box + 9, yy);
            if (done[index]) { ctx.strokeStyle = "#a4a9b3"; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(item.x + 16 + box + 9, yy - fs * .35); ctx.lineTo(Math.min(item.x + item.width - 16, item.x + 16 + box + 9 + ctx.measureText((entry || "Пустой пункт").slice(0,70)).width), yy - fs * .35); ctx.stroke(); }
            yy += fs * 1.75;
          });
        } else if (item.kind === "quiz") {
          const options = item.quizOptions?.length ? item.quizOptions : ["Вариант 1", "Вариант 2"];
          const correct = Math.max(0, Math.min(options.length - 1, item.quizCorrect ?? 0));
          const selectedAnswer = item.quizSelected;
          const revealed = item.quizRevealed === true;
          const fs = Math.max(10, Math.min(32, item.fontSize ?? 15));
          const accent = item.color ?? "#5355c9";
          ctx.fillStyle = "#fff"; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.fill();
          ctx.strokeStyle = "#e0e3e9"; ctx.lineWidth = 1; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.stroke();
          ctx.fillStyle = accent; ctx.beginPath(); ctx.arc(item.x + 28, item.y + 28, 13, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = "#fff"; ctx.font = "700 16px Arial, sans-serif"; ctx.textAlign = "center"; ctx.fillText("?", item.x + 28, item.y + 34); ctx.textAlign = "start";
          ctx.fillStyle = "#252733"; ctx.font = `700 ${Math.max(14, fs + 1)}px Arial, sans-serif`;
          wrapText(item.text || "Вопрос", item.x + 50, item.y + 28, Math.max(40, item.width - 68), fs * 1.35, 3);
          let yy = item.y + 78;
          const rowH = Math.max(34, fs * 2.15);
          options.slice(0, 8).forEach((option, index) => {
            const isCorrect = revealed && index === correct;
            const isWrong = revealed && selectedAnswer === index && index !== correct;
            ctx.fillStyle = isCorrect ? "#edf8ef" : isWrong ? "#fff0f1" : selectedAnswer === index ? `${accent}14` : "#f9fafb";
            ctx.strokeStyle = isCorrect ? "#53a86a" : isWrong ? "#d76676" : selectedAnswer === index ? accent : "#e1e4e9";
            ctx.lineWidth = selectedAnswer === index || isCorrect || isWrong ? 1.8 : 1;
            roundedRect(item.x + 16, yy, item.width - 32, rowH - 6, 8); ctx.fill(); ctx.stroke();
            ctx.fillStyle = isCorrect ? "#438a57" : isWrong ? "#b94b5c" : accent;
            ctx.font = `700 ${Math.max(10, fs - 1)}px Arial, sans-serif`;
            ctx.fillText(String.fromCharCode(65 + index), item.x + 28, yy + rowH / 2 + 2);
            ctx.fillStyle = "#343944"; ctx.font = `${fs}px Arial, sans-serif`;
            ctx.fillText((option || `Вариант ${index + 1}`).slice(0, 70), item.x + 54, yy + rowH / 2 + 2);
            yy += rowH;
          });
          if (revealed && item.quizExplanation?.trim()) {
            ctx.fillStyle = "#66707e"; ctx.font = `${Math.max(10, fs - 2)}px Arial, sans-serif`;
            wrapText(item.quizExplanation, item.x + 16, Math.min(item.y + item.height - 34, yy + 4), item.width - 32, fs * 1.2, 2);
          }
        } else if (item.kind === "flashcard") {
          const fs = Math.max(10, Math.min(48, item.fontSize ?? 18));
          const accent = item.color ?? "#5355c9";
          const flipped = item.flashcardFlipped === true;
          ctx.fillStyle = "#fff"; roundedRect(item.x, item.y, item.width, item.height, 14); ctx.fill();
          ctx.strokeStyle = accent; ctx.globalAlpha = .35; ctx.lineWidth = 2; roundedRect(item.x, item.y, item.width, item.height, 14); ctx.stroke(); ctx.globalAlpha = 1;
          ctx.fillStyle = accent; ctx.font = "700 11px Arial, sans-serif"; ctx.fillText(flipped ? "ОТВЕТ" : "ВОПРОС", item.x + 18, item.y + 26);
          ctx.fillStyle = "#2d313a"; ctx.font = `${fs}px Arial, sans-serif`; wrapText(flipped ? (item.flashcardBack || "Ответ") : (item.text || "Вопрос"), item.x + 18, item.y + 58, item.width - 36, fs * 1.35, Math.max(2, Math.floor((item.height - 86) / (fs * 1.35))));
        } else if (item.kind === "cover") {
          const fs = Math.max(10, Math.min(48, item.fontSize ?? 17));
          const accent = item.color ?? "#5355c9";
          if (item.coverOpen) {
            ctx.globalAlpha = .10; ctx.fillStyle = accent; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.fill(); ctx.globalAlpha = 1;
            ctx.strokeStyle = accent; ctx.lineWidth = 2; ctx.setLineDash([7, 6]); roundedRect(item.x, item.y, item.width, item.height, 12); ctx.stroke(); ctx.setLineDash([]);
            ctx.fillStyle = accent; ctx.font = `700 ${Math.max(12, fs - 2)}px Arial, sans-serif`; ctx.fillText("Ответ открыт", item.x + 16, item.y + 28);
          } else {
            ctx.fillStyle = accent; roundedRect(item.x, item.y, item.width, item.height, 12); ctx.fill();
            ctx.fillStyle = "#fff"; ctx.font = `700 ${fs}px Arial, sans-serif`; wrapText(item.text || "Открыть ответ", item.x + 18, item.y + Math.min(item.height / 2, fs + 26), item.width - 36, fs * 1.3, 4);
          }
        } else if (item.kind === "formula") {
          ctx.fillStyle = "#fff"; roundedRect(item.x, item.y, item.width, item.height, 10); ctx.fill();
          ctx.strokeStyle = "#e0e3e9"; ctx.lineWidth = 1; roundedRect(item.x, item.y, item.width, item.height, 10); ctx.stroke();
          const formulaSize = Math.max(12, Math.min(96, item.fontSize ?? 28));
          ctx.fillStyle = item.color ?? "#20242c"; ctx.font = `italic ${formulaSize}px Georgia, serif`;
          wrapText(formulaToPlainText(item.text), item.x + 18, item.y + Math.min(item.height - 16, formulaSize + 18), Math.max(30, item.width - 36), formulaSize * 1.32, Math.max(1, Math.floor((item.height - 24) / (formulaSize * 1.32))));
        } else if (item.kind === "sticky") {
          ctx.fillStyle = item.color ?? "#fff3a6"; roundedRect(item.x, item.y, item.width, item.height, 10); ctx.fill();
          ctx.fillStyle = "#252733"; ctx.font = `${item.fontSize ?? 20}px Arial, sans-serif`; wrapText(item.text, item.x + 14, item.y + 30, Math.max(20, item.width - 28), (item.fontSize ?? 20) * 1.25, 18);
          ctx.save();
          for(const ink of item.stickerInk??[]){
            const {points,weight}=stickerInkPixels(item,ink);
            ctx.globalAlpha=ink.kind==="marker"?.32:1;ctx.lineWidth=weight;
            ctx.strokeStyle=ctx.fillStyle=ink.color;ctx.lineCap=ctx.lineJoin="round";
            ctx.beginPath();ctx.moveTo(item.x+points[0].x,item.y+points[0].y);
            if(points.length===1){ctx.arc(item.x+points[0].x,item.y+points[0].y,weight/2,0,Math.PI*2);ctx.fill();}
            else{for(const p of points.slice(1))ctx.lineTo(item.x+p.x,item.y+p.y);ctx.stroke();}
          }
          ctx.restore();
        } else if (item.kind === "text") {
          ctx.fillStyle = "#252733"; ctx.font = `${item.fontSize ?? 20}px Arial, sans-serif`; wrapText(item.text, item.x, item.y + (item.fontSize ?? 20), Math.max(20, item.width), (item.fontSize ?? 20) * 1.25, 30);
        } else if (item.kind === "shape") {
          const c = item.color ?? "#6064d4"; ctx.strokeStyle = c; ctx.fillStyle = c; ctx.lineWidth = 3;
          if (item.shapeType === "ellipse") { ctx.beginPath(); ctx.ellipse(cx, cy, item.width / 2 - 3, item.height / 2 - 3, 0, 0, Math.PI * 2); ctx.stroke(); }
          else if (item.shapeType === "diamond") { ctx.beginPath(); ctx.moveTo(cx, item.y + 3); ctx.lineTo(item.x + item.width - 3, cy); ctx.lineTo(cx, item.y + item.height - 3); ctx.lineTo(item.x + 3, cy); ctx.closePath(); ctx.stroke(); }
          else if (item.shapeType === "circle") { const r=Math.min(item.width,item.height)/2-3;ctx.beginPath();ctx.arc(cx,cy,r,0,Math.PI*2);ctx.stroke(); }
          else if (item.shapeType === "square") { const side=Math.min(item.width,item.height)-6;ctx.strokeRect(cx-side/2,cy-side/2,side,side); }
          else if (item.shapeType === "triangle") { ctx.beginPath(); ctx.moveTo(cx, item.y + 3); ctx.lineTo(item.x + item.width - 4, item.y + item.height - 4); ctx.lineTo(item.x + 4, item.y + item.height - 4); ctx.closePath(); ctx.stroke(); }
          else if (item.shapeType === "rightTriangle") { ctx.beginPath();ctx.moveTo(item.x+4,item.y+4);ctx.lineTo(item.x+4,item.y+item.height-4);ctx.lineTo(item.x+item.width-4,item.y+item.height-4);ctx.closePath();ctx.stroke(); }
          else if (item.shapeType === "parallelogram") { ctx.beginPath();ctx.moveTo(item.x+item.width*.22,item.y+3);ctx.lineTo(item.x+item.width-3,item.y+3);ctx.lineTo(item.x+item.width*.78,item.y+item.height-3);ctx.lineTo(item.x+3,item.y+item.height-3);ctx.closePath();ctx.stroke(); }
          else if (item.shapeType === "trapezoid") { ctx.beginPath();ctx.moveTo(item.x+item.width*.22,item.y+3);ctx.lineTo(item.x+item.width*.78,item.y+3);ctx.lineTo(item.x+item.width-3,item.y+item.height-3);ctx.lineTo(item.x+3,item.y+item.height-3);ctx.closePath();ctx.stroke(); }
          else if (item.shapeType === "pentagon") { ctx.beginPath();ctx.moveTo(cx,item.y+3);ctx.lineTo(item.x+item.width-3,item.y+item.height*.38);ctx.lineTo(item.x+item.width*.78,item.y+item.height-3);ctx.lineTo(item.x+item.width*.22,item.y+item.height-3);ctx.lineTo(item.x+3,item.y+item.height*.38);ctx.closePath();ctx.stroke(); }
          else if (item.shapeType === "arrow") { ctx.beginPath(); ctx.moveTo(item.x + 4, cy - item.height * .12); ctx.lineTo(item.x + item.width * .62, cy - item.height * .12); ctx.lineTo(item.x + item.width * .62, item.y + item.height * .2); ctx.lineTo(item.x + item.width - 4, cy); ctx.lineTo(item.x + item.width * .62, item.y + item.height * .8); ctx.lineTo(item.x + item.width * .62, cy + item.height * .12); ctx.lineTo(item.x + 4, cy + item.height * .12); ctx.closePath(); ctx.fill(); }
          else if (item.shapeType === "hexagon") { ctx.beginPath(); ctx.moveTo(item.x + item.width * .25, item.y + 3); ctx.lineTo(item.x + item.width * .75, item.y + 3); ctx.lineTo(item.x + item.width - 3, cy); ctx.lineTo(item.x + item.width * .75, item.y + item.height - 3); ctx.lineTo(item.x + item.width * .25, item.y + item.height - 3); ctx.lineTo(item.x + 3, cy); ctx.closePath(); ctx.fill(); }
          else if (item.shapeType === "star") { ctx.beginPath(); for (let n = 0; n < 10; n++) { const a = -Math.PI / 2 + n * Math.PI / 5; const r = n % 2 === 0 ? Math.min(item.width, item.height) * .46 : Math.min(item.width, item.height) * .2; const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r; n ? ctx.lineTo(px, py) : ctx.moveTo(px, py); } ctx.closePath(); ctx.fill(); }
          else { roundedRect(item.x + 2, item.y + 2, item.width - 4, item.height - 4, item.shapeType === "rounded" ? 14 : 2); ctx.stroke(); }
        } else if (item.kind === "image") {
          const img = await loadImage(item);
          if (img) {
            ctx.save();
            roundedRect(item.x, item.y, item.width, item.height, 8);ctx.clip();
            if(item.imageCrop){
              const crop=item.imageCrop;
              ctx.drawImage(img,
                crop.x*img.naturalWidth,crop.y*img.naturalHeight,
                crop.width*img.naturalWidth,crop.height*img.naturalHeight,
                item.x,item.y,item.width,item.height);
            }else ctx.drawImage(img,item.x,item.y,item.width,item.height);
            ctx.restore();
          }
          else { ctx.fillStyle = "#eef0f4"; roundedRect(item.x, item.y, item.width, item.height, 8); ctx.fill(); }
        } else if (item.kind === "pdf") {
          ctx.fillStyle = "#fff"; ctx.strokeStyle = "#d8dce5"; ctx.lineWidth = 1.5; roundedRect(item.x, item.y, item.width, item.height, 8); ctx.fill(); ctx.stroke();
          const pdfBlob=item.assetId?await readBoardAsset(item.assetId):null;
          if(!pdfBlob)throw new Error(`Не найден исходный PDF: ${item.name??"Документ"}`);
          const {renderPdfPageCanvas}=await import("./pdfPagination");
          const page=await renderPdfPageCanvas(pdfBlob,item.pdfPage??1);
          const fit=Math.min(item.width/page.width,item.height/page.height), w=page.width*fit,h=page.height*fit;
          ctx.save();roundedRect(item.x,item.y,item.width,item.height,8);ctx.clip();
          ctx.drawImage(page,item.x+(item.width-w)/2,item.y+(item.height-h)/2,w,h);ctx.restore();
          page.width=0;page.height=0;
        }
        ctx.restore();
      }
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png", .96));
      if (!blob) throw new Error("Не удалось создать PNG");
      const base = (title || "board").replace(/[\\/:*?"<>|]+/g, "_").slice(0, 70);
      const suffix = scope === "selection" ? "_selection" : scope === "frame" ? `_${(frameForExport?.text || "frame").replace(/[\/:*?"<>|]+/g, "_").slice(0, 40)}` : "";
      if (!await saveExport(blob, `${base}${suffix}.png`)) { setNotice("Сохранение отменено"); return; }
      setNotice(`PNG сохранён · ${canvas.width} × ${canvas.height}`);
    } catch (error) {
      setNotice(error instanceof Error ? `Не удалось экспортировать PNG: ${error.message}` : "Не удалось экспортировать PNG");
    }
  };

  const copySelected = () => {
    if (!selected.length) return;
    const ids = expandedIdsForFrameSelection(selected);
    clipboard.current = itemsRef.current
      .filter((item) => ids.includes(item.id))
      .map(deepItem);
    setNotice(`Скопировано объектов: ${clipboard.current.length}`);
  };

  const placeCopies=(copies:Item[])=>{
    if(!copies.length||!canEdit)return;

    commit([...itemsRef.current,...copies]);

    setSelected(copies.map(item=>item.id));
    return copies;
  };

  const duplicateSelected = () => {
    if (rejectStudentStructuralEdit()) return;
    if (!selected.length) return;
    const ids = expandedIdsForFrameSelection(selected);
    const copies = cloneItems(itemsRef.current.filter((item) => ids.includes(item.id)));
    if(!placeCopies(copies))return;

    setNotice(ids.length > selected.length ? `Фрейм продублирован вместе с содержимым: ${copies.length}` : `Создано копий: ${copies.length}`);
  };

  const pasteClipboard = () => {
    if (!clipboard.current.length) return;
    const copies=placeCopies(cloneItems(clipboard.current));
    if(copies)clipboard.current=copies.map(deepItem);
  };

  const deleteSelected = () => {
    if (!selected.length) return;
    const lockedIds = new Set(itemsRef.current.filter((item) => !isBoardOwner&&selected.includes(item.id) &&
      isLockableBoardItem(item)&&item.locked).map((item) => item.id));
    const foreignIds = new Set(itemsRef.current.filter(item=>selected.includes(item.id)&&
      !canRemoveBoardItem(item,authUser.id,isStudent,isBoardOwner)).map(item=>item.id));
    const deletable = selected.filter((id) => !lockedIds.has(id)&&!foreignIds.has(id));
    if(foreignIds.size)setNotice("Чужие объекты и задания сохранены; штрихи можно удалять независимо от автора");
    if (!deletable.length) {
      setNotice(foreignIds.size?
        "Чужую работу и задания преподавателя удалять нельзя":
        "Сначала разблокируйте выбранные объекты");
      return;
    }

    commit(itemsRef.current.filter((item) => !deletable.includes(item.id)));
    setSelected(selected.filter((id) => lockedIds.has(id)||foreignIds.has(id)));
    flushSave();
  };

  const moveLayer = (front: boolean) => {
    if (rejectStudentStructuralEdit()) return;
    if (!selected.length || selectionLocked) return;
    const chosen = itemsRef.current.filter((item) => selected.includes(item.id));
    const rest = itemsRef.current.filter((item) => !selected.includes(item.id));
    commit(front ? [...rest, ...chosen] : [...chosen, ...rest]);
  };

  const moveLayerStep = (forward: boolean) => {
    if (rejectStudentStructuralEdit()) return;
    if (!selected.length || selectionLocked) return;
    const next = [...itemsRef.current];
    const chosen = new Set(selected);
    if (forward) {
      for (let i = next.length - 2; i >= 0; i--) {
        if (chosen.has(next[i].id) && !chosen.has(next[i + 1].id)) {
          [next[i], next[i + 1]] = [next[i + 1], next[i]];
        }
      }
    } else {
      for (let i = 1; i < next.length; i++) {
        if (chosen.has(next[i].id) && !chosen.has(next[i - 1].id)) {
          [next[i], next[i - 1]] = [next[i - 1], next[i]];
        }
      }
    }
    commit(next);
  };

  const groupSelected = () => {
    if (rejectStudentStructuralEdit()) return;
    if (selected.length < 2 || selectionLocked) return;
    const groupId = createId();
    commit(itemsRef.current.map((item) => selected.includes(item.id) ? { ...item, groupId } : item));
    setNotice(`Сгруппировано объектов: ${selected.length}`);
  };

  const ungroupSelected = () => {
    if (rejectStudentStructuralEdit()) return;
    const groupIds = new Set(
      itemsRef.current
        .filter((item) => selected.includes(item.id) && item.groupId)
        .map((item) => item.groupId!),
    );
    if (!groupIds.size || selectionLocked) return;
    commit(itemsRef.current.map((item) => item.groupId && groupIds.has(item.groupId) ? { ...item, groupId: undefined } : item));
    setNotice("Группа разобрана");
  };

  const toggleLockSelected = () => {
    if(!canChangeObjectLocks){setNotice("Блокировка объектов доступна преподавателю");return;}
    if (rejectStudentStructuralEdit()) return;
    if (!selected.length) return;
    const lockable=selectedItems.filter(isLockableBoardItem);
    if(!lockable.length){setNotice("Штрихи пера и маркера нельзя блокировать");return;}
    const shouldLock = lockable.some((item) => !item.locked);

    commit(itemsRef.current.map((item) => selected.includes(item.id)&&isLockableBoardItem(item) ? { ...item, locked: shouldLock } : item));
    setNotice(shouldLock ? "Объекты заблокированы" : "Объекты разблокированы");
  };

  const alignSelected = (mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") => {
    if (!canEdit || selectionLocked ||
        selected.some(id=>!canTransformBoardObject(itemsRef.current.find(item=>item.id===id)))) return;
    const chosen = itemsRef.current.filter((i) => selected.includes(i.id));
    const bounds = boundsOf(chosen);
    if (!bounds || chosen.length < 2) return;
    const ids = new Set(chosen.map((i) => i.id));
    commit(itemsRef.current.map((item) => {
      if (!ids.has(item.id)) return item;
      if (mode === "left") return { ...item, x: bounds.x };
      if (mode === "hcenter") return { ...item, x: bounds.x + (bounds.width - item.width) / 2 };
      if (mode === "right") return { ...item, x: bounds.x + bounds.width - item.width };
      if (mode === "top") return { ...item, y: bounds.y };
      if (mode === "vcenter") return { ...item, y: bounds.y + (bounds.height - item.height) / 2 };
      return { ...item, y: bounds.y + bounds.height - item.height };
    }));
  };

  const equalizeSelectedSize = (axis: "width" | "height" | "both") => {
    const selectedItems = itemsRef.current.filter((item) => selected.includes(item.id) && !item.locked);
    if (selectedItems.length < 2) return;
    const reference = selectedItems[0];
    const ids = new Set(selectedItems.map((item) => item.id));
    commit(itemsRef.current.map((item) => !ids.has(item.id) ? item : {
      ...item,
      ...(axis === "width" || axis === "both" ? { width: reference.width } : {}),
      ...(axis === "height" || axis === "both" ? { height: reference.height } : {}),
    }));
    setNotice(axis === "both" ? "Размер объектов выровнен" : axis === "width" ? "Ширина объектов выровнена" : "Высота объектов выровнена");
  };

  const distributeSelected = (axis: "x" | "y") => {
    if (selectionLocked) return;
    const chosen = itemsRef.current.filter((i) => selected.includes(i.id));
    if (chosen.length < 3) return;
    const sorted = [...chosen].sort((a, b) => axis === "x" ? a.x - b.x : a.y - b.y);
    const first = sorted[0], last = sorted[sorted.length - 1];
    const totalSize = sorted.reduce((sum, i) => sum + (axis === "x" ? i.width : i.height), 0);
    const span = axis === "x"
      ? (last.x + last.width - first.x)
      : (last.y + last.height - first.y);
    const gap = (span - totalSize) / (sorted.length - 1);
    let cursor = axis === "x" ? first.x : first.y;
    const positions = new Map<string, number>();
    for (const item of sorted) {
      positions.set(item.id, cursor);
      cursor += (axis === "x" ? item.width : item.height) + gap;
    }
    commit(itemsRef.current.map((item) => {
      const pos = positions.get(item.id);
      if (pos == null) return item;
      return axis === "x" ? { ...item, x: pos } : { ...item, y: pos };
    }));
  };

  const rotateSelected = (degrees: number) => {
    if (!canEdit || !selected.length || selectionLocked ||
        selected.some(id=>!canTransformBoardObject(itemsRef.current.find(item=>item.id===id)))) return;
    const chosen = itemsRef.current.filter((item) => selected.includes(item.id));
    const bounds = boundsOf(chosen);
    if (!bounds) return;
    if (chosen.length === 1) {
      commit(itemsRef.current.map((item) =>
        selected.includes(item.id)
          ? { ...item, rotation: (((item.rotation ?? 0) + degrees) % 360 + 360) % 360 }
          : item,
      ));
      return;
    }
    const cx = bounds.x + bounds.width / 2;
    const cy = bounds.y + bounds.height / 2;
    const rad = degrees * Math.PI / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    commit(itemsRef.current.map((item) => {
      if (!selected.includes(item.id)) return item;
      const ox = item.x + item.width / 2 - cx;
      const oy = item.y + item.height / 2 - cy;
      const ncx = cx + ox * cos - oy * sin;
      const ncy = cy + ox * sin + oy * cos;
      return {
        ...item,
        x: ncx - item.width / 2,
        y: ncy - item.height / 2,
        rotation: (((item.rotation ?? 0) + degrees) % 360 + 360) % 360,
      };
    }));
  };

  const resetRotationSelected = () => {
    if (!canEdit || !selected.length || selectionLocked ||
        selected.some(id=>!canTransformBoardObject(itemsRef.current.find(item=>item.id===id)))) return;
    commit(itemsRef.current.map((item) => selected.includes(item.id) ? { ...item, rotation: 0 } : item));
  };

  const renameSelectedFrame = () => {
    if (!singleSelected || singleSelected.kind !== "frame" || singleSelected.locked) return;
    startEdit(singleSelected);
  };

  const selectFrameContents = () => {
    if (!singleSelected || singleSelected.kind !== "frame") return;
    const frame = singleSelected;
    const contained = itemsRef.current.filter((item) => {
      if (item.id === frame.id || item.hidden || item.kind === "frame") return false;
      const cx = item.x + item.width / 2;
      const cy = item.y + item.height / 2;
      return cx >= frame.x && cx <= frame.x + frame.width && cy >= frame.y && cy <= frame.y + frame.height;
    });
    setSelected([frame.id, ...contained.map((item) => item.id)]);
    setNotice(contained.length ? `Выбрано объектов во фрейме: ${contained.length}` : "Во фрейме пока нет объектов");
  };

  const resizeSelectedFrame = (ratio: "16:9" | "4:3" | "A4") => {

    if (!singleSelected || singleSelected.kind !== "frame" || selectionLocked) return;
    const centerX = singleSelected.x + singleSelected.width / 2;
    const centerY = singleSelected.y + singleSelected.height / 2;
    const next = ratio === "16:9"
      ? { width: 800, height: 450 }
      : ratio === "4:3"
        ? { width: 720, height: 540 }
        : { width: 760, height: 538 };
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? {
      ...item,
      width: next.width,
      height: next.height,
      x: centerX - next.width / 2,
      y: centerY - next.height / 2,
    } : item));
  };

  const fitSelectedFrameToContents = () => {

    if (!singleSelected || singleSelected.kind !== "frame" || selectionLocked) return;
    const content = containedByFrame(singleSelected, itemsRef.current);
    const contentBounds = boundsOf(content);
    if (!contentBounds) {
      setNotice("Во фрейме пока нет объектов");
      return;
    }
    const padX = 48;
    const padBottom = 48;
    const titleSpace = 72;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? {
      ...item,
      x: contentBounds.x - padX,
      y: contentBounds.y - titleSpace,
      width: contentBounds.width + padX * 2,
      height: contentBounds.height + titleSpace + padBottom,
    } : item));
    setNotice(`Фрейм подогнан по содержимому: ${content.length}`);
  };

  const createFrameAroundSelection = () => {

    const chosen = itemsRef.current.filter((item) => selected.includes(item.id) && item.kind !== "frame" && !item.hidden);
    const chosenBounds = boundsOf(chosen);
    if (!chosenBounds) return;
    const padX = 52;
    const titleSpace = 76;
    const padBottom = 52;
    const count = itemsRef.current.filter((item) => item.kind === "frame").length + 1;
    const frame: Item = {
      id: createId(),
      kind: "frame",
      x: chosenBounds.x - padX,
      y: chosenBounds.y - titleSpace,
      width: chosenBounds.width + padX * 2,
      height: chosenBounds.height + titleSpace + padBottom,
      text: `Раздел ${count}`,
      color: "#8b8f9a",
      presentationOrder: nextPresentationOrder(),
    };

    commit([frame, ...itemsRef.current]);
    setSelected([frame.id]);
    setNotice(`Создан фрейм вокруг объектов: ${chosen.length}`);
    window.setTimeout(() => startEdit(frame), 0);
  };

  const finalizePhysicalEditor=(next:Item,create:boolean)=>{
    const origin=detachedEditorOrigin.current;
    if(origin?.base.id!==next.id)return false;
    // Existing component changes are committed live. Finalize only the title,
    // never restore old geometry or resurrect an existing deleted object.
    if(!create&&!origin.existing&&!itemsRef.current.some(item=>item.id===next.id))return true;
    return saveDetachedEditor(origin.base,next,create,["text"]);
  };
  const isMotionGraph=(id:string|undefined)=>[
    "physics-motion","physics-speed","physics-accelerated-speed",
    "physics-acceleration","physics-braking","physics-rest"
  ].includes(id??"");
  // These callbacks replace one existing assignment. Run the same permission
  // and wire checks without rebuilding maps of every stroke on each keystroke.
  const commitSubjectChange=(latest:Item,updated:Item,options?:{immediatePaint?:boolean;labSimulation?:boolean})=>{

    if(!pendingEditorBases.current.has(latest.id))pendingEditorBases.current.set(latest.id,latest);
    commit(itemsRef.current.map(item=>item.id===latest.id?updated:item),{...options,publishLiveEdits:false});
  };
  const liveMotionGraphUpdate=(itemId:string,before:Item,next:Item)=>{
    const latest=itemsRef.current.find(item=>item.id===itemId);
    if(!latest||latest.hidden||!isMotionGraph(latest.graphFigureId)||latest.locked||
      !canEdit||structurallyLockedForStudent(latest))return;
    const updated=mergeEditedValue(before,next,withMotionPointIds(latest));
    if((updated.graphPoints?.length??0)>graphPointLimit(updated.graphFigureId))return;
    if(JSON.stringify(updated)===JSON.stringify(latest))return;
    if(isStudent&&!isBoardOwner&&blockedStudentObjectEdits([latest],[updated],authUser.id).length){
      setNotice("Это изменение защищено преподавателем");return;
    }
    commitSubjectChange(latest,updated);
    if((acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===latest.id),updated)))
      workChannel.current?.publishEdit(latest.id,editorDiff(latest,updated));
  };
  const liveOrganicEditorUpdate=(before:Item,next:Item)=>{
     const latest=itemsRef.current.find(candidate=>candidate.id===next.id);
     if(!latest||latest.hidden||latest.locked||!canEdit||structurallyLockedForStudent(latest))return;
     const updated=mergeOrganicBoardEdit(before,next,latest);
     if(updated===latest)return;
     commitSubjectChange(latest,updated);
     {
       // Do not show a protected edit to other participants when the existing
       // commit permission gate refused it. display() advances itemsRef
       // synchronously only for accepted Legacy edits.
       const committed=itemsRef.current.find(candidate=>candidate.id===latest.id);
       const ops=committed?editorDiff(latest,committed):[];
       if(ops.length)workChannel.current?.publishEdit(latest.id,ops);
     }
   };
   const liveChemistryBenchUpdate=(before:Item,next:Item,simulationOnly=false)=>{
     const latest=itemsRef.current.find(v=>v.id===next.id);
     if(!latest||latest.graphFigureId!=="chem-experiment-free"||
       latest.hidden||latest.locked||!canEdit||structurallyLockedForStudent(latest))return;
     if(JSON.stringify(before.scienceLabBench)===JSON.stringify(next.scienceLabBench))return;
     // Thermal callbacks can be queued before a teacher clears or replaces
     // the table. Do not accept those callbacks into the new generation.
     if(simulationOnly&&readLabBench(before).tableEpoch!==readLabBench(latest).tableEpoch)return;
     const merged=mergeLabBench(readLabBench(before),readLabBench(next),readLabBench(latest));
     const updated={...latest,scienceLabBench:merged,scienceReagents:undefined,
       scienceExperimentStage:undefined};
     if(JSON.stringify(updated.scienceLabBench)===JSON.stringify(latest.scienceLabBench))return;
     commitSubjectChange(latest,updated,{labSimulation:simulationOnly});
     workChannel.current?.publishEdit(latest.id,labLiveEditorDiff(latest,updated));
   };
   const liveChemicalEquationUpdate=(before:Item,next:Item)=>{
     const latest=itemsRef.current.find(candidate=>candidate.id===next.id);
     if(!latest||!latest.graphFigureId?.startsWith("chem-formula-")||
        latest.hidden||latest.locked||!canEdit||structurallyLockedForStudent(latest))return;
     const fields=(value:Item)=>({
       graphExpression:value.graphExpression??"",
       scienceReactionConditions:value.scienceReactionConditions??"",
       scienceReactionDomain:value.scienceReactionDomain??"inorganic",
       scienceReactionSteps:value.scienceReactionSteps??[]
     });
     const merged=mergeEditedValue(fields(before),fields(next),fields(latest));
     const updated={...latest,...merged};
     if(JSON.stringify(fields(updated))===JSON.stringify(fields(latest)))return;
     if(isStudent&&!isBoardOwner&&blockedStudentObjectEdits([latest],[updated],authUser.id).length){
       setNotice("Это изменение защищено преподавателем");return;
     }
     commitSubjectChange(latest,updated);
     if((acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===latest.id),updated)))
       workChannel.current?.publishEdit(latest.id,editorDiff(latest,updated));
   };
   const patchSubjectBoardEntry=(boardId:string,entryId:string,changes:Partial<import("./boardModel").SubjectBoardEntry>,teacherOnly=false,base?:import("./boardModel").SubjectBoardEntry)=>{
     const latest=itemsRef.current.find(value=>value.id===boardId);
     if(!latest||!isSubjectBoard(latest)||latest.locked||!canEdit||(teacherOnly&&!roleCapabilities.canUseTeacherTools))return;
     const entries=latest.subjectBoardEntries??[];
     const current=entries.find(entry=>entry.id===entryId);
     if(!current||!entryBelongsToSubject(boardTone(latest),current))return;
     const tone=boardTone(latest);
     if(changes.subject&&changes.subject!==tone)return;
     // Existing archived formats stay editable, but switching to a retired type is not allowed.
     if(changes.format&&changes.format!==current.format&&current.kind==="task"&&
       !subjectTaskTypeAllowed(tone,changes.format))return;
     if(changes.format&&changes.format!==current.format&&!roleCapabilities.canUseTeacherTools)return;
     if(!roleCapabilities.canUseTeacherTools&&Object.keys(changes).some(key=>!["answer","workedSolution","activityResponse","russianWork"].includes(key)))return;
     if(base&&base.id!==current.id)return;
     const origin=base??current;
     const updated=mergeEditedValue(origin,{...origin,...changes,subject:tone},current,"subjectBoardEntries");
     if(JSON.stringify(updated)===JSON.stringify(current))return;
     const next={...latest,subjectBoardEntries:entries.map(entry=>entry.id===entryId?updated:entry)};
     // Controlled worksheet inputs and editor buttons must observe the latest
     // entry before the next input event. Frame-batched painting is for
     // gestures; deferring these edits can overwrite a just-entered question
     // when the teacher immediately adds another row or marks punctuation.
     commitSubjectChange(latest,next,{immediatePaint:true});
     workChannel.current?.publishEdit(latest.id,editorDiff(latest,next));
   };
   const growSubjectBoard=(boardId:string,neededHeight:number)=>{
     const latest=itemsRef.current.find(value=>value.id===boardId);
     if(!canEdit||!latest||!isSubjectBoard(latest)||latest.locked||!Number.isFinite(neededHeight))return;
     const newHeight=Math.min(24000,Math.ceil(neededHeight/40)*40);
     if(newHeight<=latest.height)return;
     const updated={...latest,height:newHeight};
     commitSubjectChange(latest,updated);
     workChannel.current?.publishEdit(latest.id,editorDiff(latest,updated));
   };
   const removeSubjectBoardEntry=(boardId:string,entryId:string)=>{
     const latest=itemsRef.current.find(value=>value.id===boardId);
     if(!latest||!isSubjectBoard(latest)||latest.locked||!canEdit||!roleCapabilities.canUseTeacherTools)return;
     const owned=latest.subjectBoardEntries?.find(entry=>entry.id===entryId);
     if(!owned||!entryBelongsToSubject(boardTone(latest),owned))return;
     const remaining=(latest.subjectBoardEntries??[]).filter(entry=>entry.id!==entryId);
     if(!remaining.length&&(provisionalChemistryWorksheets.current.has(boardId)||provisionalSubjectTaskBoards.current.has(boardId)||latest.subjectBoardStandalone)){
       provisionalChemistryWorksheets.current.delete(boardId);
       provisionalSubjectTaskBoards.current.delete(boardId);
       commit(itemsRef.current.filter(value=>value.id!==boardId));
       setSelected([]);return;
     }
     const next={...latest,subjectBoardEntries:remaining};
     commitSubjectChange(latest,next);
     workChannel.current?.publishEdit(latest.id,editorDiff(latest,next));
   };
   const moveSubjectBoardEntry=(boardId:string,entryId:string,direction:-1|1)=>{
     const latest=itemsRef.current.find(value=>value.id===boardId);
     if(!latest||!isSubjectBoard(latest)||latest.locked||!canEdit||!roleCapabilities.canUseTeacherTools)return;
     const entries=latest.subjectBoardEntries??[];
     const from=entries.findIndex(value=>value.id===entryId),to=from+direction;
     if(!entries.every(entry=>entryBelongsToSubject(boardTone(latest),entry)))return;
     if(from<0||to<0||to>=entries.length)return;
     const ordered=[...entries];
     [ordered[from],ordered[to]]=[ordered[to],ordered[from]];
     const next={...latest,subjectBoardEntries:ordered};
     commitSubjectChange(latest,next);
     workChannel.current?.publishEdit(latest.id,editorDiff(latest,next));
   };
   const openSubjectBoardSolution=(boardId:string,entryId:string)=>{
     const latest=itemsRef.current.find(value=>value.id===boardId);
     if(!latest||!isSubjectBoard(latest)||latest.locked||!canEdit)return;
     if(!latest.subjectBoardEntries?.some(entry=>entry.id===entryId&&entryBelongsToSubject(boardTone(latest),entry)))return;
     setSubjectBoardSolution({boardId,entryId});
   };
   const closeSubjectBoardEntry=()=>{
     if(!subjectBoardEditor)return;
     const state=subjectBoardEditor;
     const current=itemsRef.current.find(value=>value.id===state.boardId);
     const entry=current?.subjectBoardEntries?.find(value=>value.id===state.entryId);
     const isEmpty=!!entry&&!subjectBoardEntryFilled(entry);
     if(provisionalChemistryWorksheets.current.has(state.boardId)||provisionalSubjectTaskBoards.current.has(state.boardId)){
       provisionalChemistryWorksheets.current.delete(state.boardId);
       provisionalSubjectTaskBoards.current.delete(state.boardId);
       if(isEmpty&&current?.subjectBoardEntries?.length===1){
         commit(itemsRef.current.filter(value=>value.id!==state.boardId));
         setSelected([]);setSubjectBoardEditor(null);return;
       }
     }
     if(isEmpty)removeSubjectBoardEntry(state.boardId,state.entryId);
     setSubjectBoardEditor(null);
   };
   /** Move one standalone chemistry object into a teacher-chosen worksheet.
    * Preserve student work and equation conditions; never create duplicates. */
   const collectChemistryObject=(sourceId:string,destinationId:string)=>{
     if(!canEdit||!roleCapabilities.canUseTeacherTools)return;
     const source=itemsRef.current.find(item=>item.id===sourceId);
     if(!source||source.locked)return;
     const standaloneTask=source.graphFigureId==="subject-board-chemistry"&&source.subjectBoardStandalone===true;
     const standaloneReaction=source.graphFigureId?.startsWith("chem-formula-")===true;
     if(!standaloneTask&&!standaloneReaction)return;
     const entries=standaloneTask?
       (source.subjectBoardEntries??[]).filter(entry=>entryBelongsToSubject("chemistry",entry)):
       (()=>{const eq=newSubjectBoardEntry(createId(),"equation","chemistry");
         return [{...eq,domain:source.scienceReactionDomain??"inorganic",
          steps:source.scienceReactionSteps?.length?source.scienceReactionSteps:
           [{expression:source.graphExpression??"",conditions:source.scienceReactionConditions??""}]}]})();
     if(!entries.some(subjectBoardEntryFilled)||standaloneReaction&&!chemistryBoardHasContent(source)){
       setNotice("Сначала заполните химический материал");return;
     }
     const existing=destinationId!=="__new__"?
       itemsRef.current.find(item=>item.id===destinationId):undefined;
     if(destinationId!=="__new__"&&(!existing||existing.graphFigureId!=="subject-board-chemistry"||
       existing.subjectBoardStandalone||existing.locked)){setNotice("Химическая доска недоступна");return;}
     const target=existing??makeSubjectToolItem("subject-board-chemistry",
       source.x+source.width/2+140,source.y+source.height/2,createId);
     if((target.subjectBoardEntries?.length??0)+entries.length>48){
       setNotice("На химической доске может быть не более 48 заданий");return;
     }
     const updated={...target,subjectBoardEntries:[...(target.subjectBoardEntries??[]),...entries]};
     if(existing&&!pendingEditorBases.current.has(existing.id))pendingEditorBases.current.set(existing.id,existing);
     commit([...itemsRef.current.filter(item=>item.id!==sourceId&&item.id!==target.id),updated] ,{publishLiveEdits:false});
     if(existing)workChannel.current?.publishEdit(existing.id,editorDiff(existing,updated));
     setSelected([updated.id]);setTool("select");
     setNotice("Материал перенесён на химическую доску");
   };
   const openSubjectBoardEntry=(boardItem:Item,mode:"equation"|"task",entryId?:string):string|null=>{
     if(!canEdit||!membershipCanSend()||!roleCapabilities.canUseTeacherTools||saveBlocked||boardResumePendingRef.current)return null;
     const stored=itemsRef.current.find(value=>value.id===boardItem.id);
     if(!stored&&(entryId||!provisionalSubjectTaskBoards.current.has(boardItem.id)&&!provisionalChemistryWorksheets.current.has(boardItem.id)))return null;
     const current=stored??boardItem;
     if(!isSubjectBoard(current)||current.locked||current.hidden)return null;
     const tone=boardTone(current);
     if(mode==="equation"&&tone!=="chemistry"){
       setNotice("Химические уравнения доступны только на химической доске");return null;
     }
     if(entryId){
       const existing=current.subjectBoardEntries?.find(entry=>entry.id===entryId);
       if(!existing||!entryBelongsToSubject(tone,existing)||existing.kind!==mode){
         setNotice("Это задание не принадлежит предмету данной доски");return null;
       }
       setSelected([current.id]);setSubjectBoardEditor({boardId:current.id,entryId,mode});return entryId;
     }
     if((current.subjectBoardEntries?.length??0)>=48){setNotice("На доске может быть до 48 заданий");return null;}
     const entry=newSubjectBoardEntry(createId(),mode,tone);
     const next={...current,subjectBoardEntries:[...(current.subjectBoardEntries??[]),entry]};
     if(!commit(stored?itemsRef.current.map(value=>value.id===current.id?next:value):[...itemsRef.current,next],{publishLiveEdits:false,immediatePaint:true})||!itemsRef.current.some(value=>value.id===current.id&&value.subjectBoardEntries?.some(e=>e.id===entry.id))){
       provisionalChemistryWorksheets.current.delete(current.id);provisionalSubjectTaskBoards.current.delete(current.id);return null;
     }
     if(stored){if(!pendingEditorBases.current.has(current.id))pendingEditorBases.current.set(current.id,current);workChannel.current?.publishEdit(current.id,editorDiff(current,next));}
     setSelected([current.id]);setTool("select");setSubjectBoardEditor({boardId:current.id,entryId:entry.id,mode});return entry.id;
   };
   const closeChemicalEquationEditor=(save:boolean)=>{
     const editing=scienceEditorItem;
     if(!editing)return;
     if(provisionalChemistryBoards.current.has(editing.id)){
       provisionalChemistryBoards.current.delete(editing.id);
       const latest=itemsRef.current.find(entry=>entry.id===editing.id);
       const hasContent=!!latest&&chemistryBoardHasContent(latest);
       if(!save&&!hasContent&&latest){
         commit(itemsRef.current.filter(entry=>entry.id!==editing.id));
         setSelected([]);setNotice("Пустая химическая доска удалена");
       }else if(latest){
         setSelected([latest.id]);
         if(save)setNotice("Химическая доска сохранена");
       }
     }else if(save)setSelected([editing.id]);
     setScienceEditorItem(null);
   };
   const livePhysicalEditorUpdate=(itemId:string,field:"scienceMechanics"|"scienceOptics"|"scienceCircuit",
    before:unknown,next:unknown)=>{
    const latest=itemsRef.current.find(candidate=>candidate.id===itemId);
    if(!latest||latest.hidden||latest.locked||!canEdit||!membershipCanSend()||boardResumePendingRef.current||structurallyLockedForStudent(latest))return;
    const merged=mergeEditedValue(before,next,latest[field]??before);
    const valid=field==="scienceMechanics"?mechanicsValid(merged):
      field==="scienceOptics"?validOptics(merged):circuitIsDocument(merged);
    if(!valid||JSON.stringify(merged)===JSON.stringify(latest[field]))return;
    const updated={...latest,[field]:merged};
    commitSubjectChange(latest,updated);
    if(acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===latest.id),updated))workChannel.current?.publishEdit(latest.id,editorDiff(latest,updated));
  };
  const subjectPhysicalAssistant=(base:Item,field:"scienceMechanics"|"scienceOptics",before:unknown,next:unknown)=>{
    if(!subjectAssistantTarget(base,false))return {ok:false,message:"Объект изменился или недоступен. Команда не применена."};
    const valid=field==="scienceMechanics"?mechanicsValid(next):validOptics(next);
    if(!valid)return {ok:false,message:"Схема не прошла проверку."};
    const latest=itemsRef.current.find(item=>item.id===base.id);
    if(!latest){
      if(!subjectAssistantStage(base))return {ok:false,message:"Черновик недоступен."};
      return {ok:true,message:"Черновик изменён. Нажмите «Сохранить на доску»."};
    }
    if(JSON.stringify(latest[field])!==JSON.stringify(before))return {ok:false,message:"Схема изменилась. Команда не применена."};
    const expected={...latest,[field]:next} as Item;
    livePhysicalEditorUpdate(base.id,field,before,next);
    return acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===base.id),expected)?{ok:true,message:"Схема изменена и проверена локально. Серверное сохранение отдельно."}:{ok:false,message:"Схема не подтверждена локально."};
  };
  const graphDraftFromItem=(item:Item):GraphDraft=>({boardWidth:item.width,boardHeight:item.height,constraints:Array.isArray(item.graphConstraints)?item.graphConstraints.filter(c=>c&&typeof c==="object"&&Number.isInteger(c.a)&&Number.isInteger(c.b)):[],magneticSnap:item.graphMagneticSnap!==false,freePathStart:item.graphFreePathStart??0,figureId:item.graphFigureId??"",rotationX:item.graphRotationX??25,rotationY:item.graphRotationY??-35,parallelMarks:[...(item.graphParallelMarks??[])],title:item.text??"",intervalStartClosed:item.graphIntervalStartClosed!==false,intervalEndClosed:item.graphIntervalEndClosed!==false,purpose:item.graphPurpose??((item.graphCircles?.length??0)>0?"unit-circle":(item.graphPolygons?.length??0)>0?"geometry":item.graphExpression?"function":"coordinates"),axisMode:item.graphAxisMode??"both",type:item.graphType??"quadratic",expression:item.graphExpression??"",connectPoints:item.graphConnectPoints!==false,a:item.graphA??1,b:item.graphB??0,c:item.graphC??0,xMin:item.graphXMin??-10,xMax:item.graphXMax??10,yMin:item.graphYMin??-10,yMax:item.graphYMax??10,grid:item.graphGrid!==false,points:(item.graphPurpose==="geometry"||item.graphFigureId==="free"?repairGeometryPointLabels(Array.isArray(item.graphPoints)?item.graphPoints:[]):(Array.isArray(item.graphPoints)?item.graphPoints:[])).map(p=>({...p})),showLabels:item.graphShowLabels!==false,snap:graphPointSnapEnabled(item),axisLabels:item.graphAxisLabels!==false,axisLabelScale:item.graphAxisLabelScale,axisLabelStep:item.graphAxisLabelStep,gridStep:item.graphGridStep??1,showCurve:item.graphShowCurve!==false,projections:item.graphProjections===true,segments:(Array.isArray(item.graphSegments)?item.graphSegments:[]).map(s=>({...s})),angles:(Array.isArray(item.graphAngles)?item.graphAngles:[]).map(g=>({...g})),circles:(Array.isArray(item.graphCircles)?item.graphCircles:[]).map(g=>({...g})),polygons:(Array.isArray(item.graphPolygons)?item.graphPolygons:[]).map(g=>({...g,points:Array.isArray(g.points)?[...g.points]:[]})),midpoints:(Array.isArray(item.graphMidpoints)?item.graphMidpoints:[]).map(g=>({...g})),triangleLines:[...(Array.isArray(item.graphTriangleLines)?item.graphTriangleLines:[])],triangleVertex:item.graphTriangleVertex??0,showArea:false,givenSides:[...(Array.isArray(item.graphGivenSides)?item.graphGivenSides:[])],givenAngles:[...(Array.isArray(item.graphGivenAngles)?item.graphGivenAngles:[])],triangleInputMode:item.graphTriangleInputMode??"SSS"});
  const graphItemFromDraft=(item:Item,d:GraphDraft):Item=>({...item,...(d.purpose==="coordinates"?{width:d.boardWidth??item.width,height:d.boardHeight??item.height}:{}),text:d.title.slice(0,100),graphFigureId:d.figureId,graphRotationX:d.rotationX,graphRotationY:d.rotationY,graphParallelMarks:d.parallelMarks,graphIntervalStartClosed:d.intervalStartClosed,graphIntervalEndClosed:d.intervalEndClosed,graphPurpose:d.purpose,graphAxisMode:d.axisMode,graphType:d.type,graphExpression:d.purpose==="function"?d.expression:"",graphConnectPoints:d.connectPoints,graphA:d.a,graphB:d.b,graphC:d.c,graphXMin:d.xMin,graphXMax:d.xMax,graphYMin:d.yMin,graphYMax:d.yMax,graphGrid:d.grid,graphPoints:d.points,graphShowLabels:d.showLabels,graphSnap:d.snap,graphConstraints:d.constraints,graphMagneticSnap:d.magneticSnap,graphFreePathStart:d.freePathStart??0,graphAxisLabels:d.axisLabels,graphAxisLabelScale:d.purpose==="coordinates"?d.axisLabelScale:undefined,graphAxisLabelStep:d.purpose==="coordinates"?d.axisLabelStep:undefined,graphGridStep:d.gridStep,graphShowCurve:d.purpose==="function"&&d.showCurve,graphProjections:d.projections,graphSegments:d.segments,graphAngles:d.angles,graphCircles:d.circles,graphPolygons:d.polygons,graphMidpoints:d.midpoints,graphTriangleLines:d.triangleLines,graphTriangleVertex:d.triangleVertex,graphShowArea:false,graphGivenSides:d.givenSides,graphGivenAngles:d.givenAngles,graphTriangleInputMode:d.triangleInputMode});
  const addCoordinatePlanePoint=(id:string,x:number,y:number)=>{
    const item=itemsRef.current.find(candidate=>candidate.id===id);
    if(!item||!isCoordinatePointGraph(item)||item.locked||!canEdit||structurallyLockedForStudent(item))return;
    const points=item.graphPoints??[];
    if(points.length>=40)return;
    commit(itemsRef.current.map(candidate=>candidate.id===id?
      {...candidate,graphPoints:[...points,{id:createId(),x,y,label:"",color:"#111111"}]}:candidate));
    setSelected([id]);
  };
  const liveGraphDraftRef=useRef<GraphDraft|null>(null);
  const [graphAssistantRevision,setGraphAssistantRevision]=useState(0);
  const graphAssistantPendingFence=useRef<{item:Item;epoch:number}|null>(null);
  const graphLiveBaseRef=useRef<Item|null>(null);
  const openGraphEditor = (item: Item) => {

    if(isSubjectBoard(item)){
      setSelected([item.id]);
      if(roleCapabilities.canUseTeacherTools)openSubjectBoardEntry(item,boardTone(item)==="chemistry"?"equation":"task");
      return;
    }
    setGraphPointEditId(null);setBoardGeometryMode(null);setBoardGeometryError("");
    if(item.kind!=="graph"||(item.locked&&item.graphFigureId!=="contour-atlas"))return;
    if(!canOpenGraphContentEditor(item)){setNotice("Уравнение на доске защищено преподавателем");return;}
    item=markDetachedEditor(item);
    if(item.graphFigureId==="lektrus-chart"){setChartEditorItem(item);return;}
    if(isSchoolDiagramId(item.graphFigureId)){setSchoolEditorItem(item);return;}
    if(item.scienceCircuit||item.graphFigureId?.startsWith("physics-circuit-")){setCircuitEditorItem(item);return;}
    if(item.scienceMechanics){setScienceEditorItem(item);return;}
    if(item.scienceOptics||["physics-optics","physics-refraction","physics-lens","physics-diverging-lens",
       "physics-plane-mirror","physics-total-reflection","physics-prism"].includes(item.graphFigureId??"")){
      setScienceEditorItem(item);return;
    }
    if(item.scienceAtomModel||item.graphFigureId==="chem-atom"){setAtomEditorItem(item);return;}
    if(item.graphFigureId==="chem-periodic"){setPeriodicEditorItem(item);return;}
    if(item.graphFigureId==="chem-experiment-free"){
      setScienceEditorItem(item);return;
    }
    if(item.graphFigureId?.startsWith("physics-")||item.graphFigureId?.startsWith("chem-")){setScienceEditorItem(item);return;}
    if(itemsRef.current.some(existing=>existing.id===item.id))setSelected([item.id]);
    const next=graphDraftFromItem(item);
    liveGraphDraftRef.current=next;
    graphLiveBaseRef.current=item;graphAssistantPendingFence.current=null;
    setGraphEditorId(item.id);setGraphDraft(next);
  };
  const closeGraphEditor=()=>{

    setGraphEditorId(null);setGraphDraft(null);setPendingMathItem(null);
    liveGraphDraftRef.current=null;graphLiveBaseRef.current=null;graphAssistantPendingFence.current=null;
  };
  const changeLiveGraphDraft=(update:GraphDraft|null|((current:GraphDraft|null)=>GraphDraft|null))=>{
    const before=liveGraphDraftRef.current;
    if(!before)return;
    const proposed=typeof update==="function"?update(before):update;
    if(!proposed||JSON.stringify(before)===JSON.stringify(proposed))return;
    const latest=graphEditorId?getCurrentItemIndex(itemsRef.current).get(graphEditorId):undefined;

    const merged=latest?mergeEditedValue(before,proposed,graphDraftFromItem(latest)):proposed;
    const changedItem=latest?graphItemFromDraft(latest,merged):undefined;
    // A student may edit the permitted point/range fields of a teacher's
    // function, but an invalid definition must never be shown as saved or
    // relayed to peers before the central permission guard rejects it.
    if(latest&&changedItem&&latest.graphPurpose==="function"&&
      !canEditMathDefinition(latest,authUser.id,isStudent,isBoardOwner)&&
      blockedStudentObjectEdits([latest],[changedItem],authUser.id).length){
      setNotice("Это изменение защищено преподавателем");return;
    }
    if(latest&&changedItem){
      if(!membershipCanSend()||latest.locked||latest.hidden||boardResumePendingRef.current||!canEdit)return;
      if(!graphLiveBaseRef.current)graphLiveBaseRef.current=latest;
      commitSubjectChange(latest,changedItem);
      const accepted=itemsRef.current.find(candidate=>candidate.id===latest.id);
      if(!accepted||JSON.stringify(accepted)!==JSON.stringify(changedItem)){
        setNotice("Изменение графика не подтверждено локально.");return;
      }
      workChannel.current?.publishEdit(latest.id,editorDiff(latest,changedItem));
    }else if(!pendingMathItem||pendingMathItem.id!==graphEditorId||!membershipCanSend()||!canEdit)return;
    liveGraphDraftRef.current=merged;setGraphDraft(merged);
  };
  const graphAssistantCommand=(prompt:string)=>{
    const id=graphEditorId,before=liveGraphDraftRef.current;
    if(!id||!before||!graphDraft||!supportsGraphAssistant(before)||!canEdit||isStudent||!roleCapabilities.canUseTeacherTools||demoMode||
      !membershipCanSend()||saveBlocked||boardResumePendingRef.current||layoutEditing||presentation||gesture.current||
      agentEditorEvidence.current.length!==1||agentEditorEvidence.current[0]!==id||JSON.stringify(before)!==JSON.stringify(graphDraft))
      return "График или права изменились. Команда не применена.";
    const latest=itemsRef.current.find(item=>item.id===id);
    const pending=pendingMathItem?.id===id&&pendingMathItem.kind==="graph"&&graphLiveBaseRef.current===pendingMathItem;
    const fence=graphAssistantPendingFence.current;
    if(fence&&(fence.item!==pendingMathItem||fence.epoch!==membershipWrite.current.epoch))return "Права или исходный черновик изменились. Команда не применена.";
    const rendered=renderedObjectResponseTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,id);
    if(latest?latest.kind!=="graph"||latest.locked||latest.hidden||!canEditMathDefinition(latest,authUser.id,isStudent,isBoardOwner)||
      remoteEditorFor(id)||!rendered||JSON.stringify(rendered)!==JSON.stringify(latest)||
      agentSelectionRef.current.length!==1||agentSelectionRef.current[0]!==id||JSON.stringify(graphDraftFromItem(latest))!==JSON.stringify(before):!pending)
      return "Объект изменился, скрыт или недоступен. Команда не применена.";
    const epoch=membershipWrite.current.epoch,result=applyGraphAssistant(before,prompt);
    if(!result.ok)return result.message;
    if(JSON.stringify(result.draft)===JSON.stringify(before))return "Без изменений.";
    if(epoch!==membershipWrite.current.epoch||!membershipCanSend()||liveGraphDraftRef.current!==before)return "Состояние изменилось. Повторите команду.";
    // Keep the native canonical model and reject invalid/unrequested data
    // before applying a live action.
    const expected=graphItemFromDraft(latest??pendingMathItem!,result.draft);
    try{parseDocument(JSON.stringify({version:1,title:"Graph",view:{x:0,y:0,zoom:1},items:[expected]}));}
    catch{return "Такое построение не прошло проверку модели.";}
    changeLiveGraphDraft(result.draft);
    if(JSON.stringify(liveGraphDraftRef.current)!==JSON.stringify(result.draft)||
      latest&&JSON.stringify(itemsRef.current.find(item=>item.id===id))!==JSON.stringify(expected))
      return "Изменение не подтверждено локально. Проверьте график.";
    if(!latest&&pendingMathItem)graphAssistantPendingFence.current={item:pendingMathItem,epoch};
    setGraphAssistantRevision(value=>value+1);
    return latest?"График изменён и проверен локально. Серверное сохранение отдельно.":"Черновик построения изменён. Нажмите «Сохранить».";
  };
  const saveGraphEditor=()=>{
    if(!graphEditorId||!liveGraphDraftRef.current){closeGraphEditor();return;}
    const d=liveGraphDraftRef.current;
    if(!membershipCanSend()||!canEdit||boardResumePendingRef.current)return;
    if(!itemsRef.current.some(item=>item.id===graphEditorId)){
      const pending=pendingMathItem?.kind==="graph"&&pendingMathItem.id===graphEditorId?pendingMathItem:null;
      if(!pending){setNotice("Исходный объект больше недоступен.");return;}
      const fence=graphAssistantPendingFence.current;
      if(fence&&(fence.item!==pending||fence.epoch!==membershipWrite.current.epoch||isStudent||!roleCapabilities.canUseTeacherTools||saveBlocked)){setNotice("Права или исходный черновик изменились. Редактор оставлен открытым.");return;}
      const expected=stampNewBoardItemAuthors(itemsRef.current,[graphItemFromDraft(pending,d)],authUser.id)[0];
      if(!commit([...itemsRef.current,expected])||!acceptedLegacyEditorDraft(itemsRef.current.find(item=>item.id===pending.id),expected)){
        setNotice("Создание не подтверждено локально. Редактор оставлен открытым.");return;
      }
      closeGraphEditor();setNotice("Построение добавлено локально");return;
    }
    closeGraphEditor();setNotice("Редактор закрыт. Изменения применялись по мере редактирования.");
  };
  // Refresh an editor after another participant updates its object. Local edits
  // already use the latest item synchronously and never overwrite the whole
  // previous draft when an unrelated point changes.
  useEffect(()=>{
    if(!graphEditorId)return;
    const current=remoteLiveItems[graphEditorId]??getCurrentItemIndex(items).get(graphEditorId);
    if(!current)return;
    const updated=graphDraftFromItem(current);
    if(JSON.stringify(updated)!==JSON.stringify(liveGraphDraftRef.current)){
      liveGraphDraftRef.current=updated;setGraphDraft(updated);
    }
  },[items,remoteLiveItems,graphEditorId]);

  // On-board school construction. Changing tools never creates a separate editor:
  // the actual board object is updated through the same undo/realtime commit.
  const activeBoardGeometryMode=(item:Item):BoardGeometryMode=>
    boardGeometryMode?.id===item.id?boardGeometryMode.mode:"move";
  const updateBoardGeometry=(before:Item,result:BoardGeometryResult):boolean=>{
    if(result.error){setBoardGeometryError(result.error);return false}
    setBoardGeometryError("");
    if(result.item!==before)commit(itemsRef.current.map(v=>v.id===before.id?result.item:v));
    return true;
  };
  const rememberBoardGeometrySelection=(item:Item,mode:BoardGeometryMode,selected:number[])=>
    setBoardGeometryMode({id:item.id,mode,selected,source:item.graphPoints??[]});
  const selectedBoardGeometryPoints=(item:Item):number[]|null=>boardGeometryMode?.id===item.id?
    resolveBoardGeometrySelection(boardGeometryMode.source,item.graphPoints??[],boardGeometryMode.selected):[];
  const editableBoardGeometry=(item:Item):Item|null=>{
    const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
    return canEdit&&latest&&!latest.locked&&!latest.hidden&&!structurallyLockedForStudent(latest)&&
      latest.kind==="graph"&&latest.graphPurpose==="geometry"&&latest.graphFigureId===item.graphFigureId?latest:null;
  };
  const staleBoardGeometrySelection="Выбранная вершина изменилась у другого участника. Выберите точки заново.";
  const cancelBoardGeometrySelection=(item:Item,mode:BoardGeometryMode)=>{
    rememberBoardGeometrySelection(item,mode,[]);setBoardGeometryError(staleBoardGeometrySelection);
  };
  const changeBoardGeometryMode=(item:Item,mode:BoardGeometryMode)=>{
    setTool("select");rememberBoardGeometrySelection(item,mode,[]);
    setGraphPointEditId(null);setBoardGeometryError("");
  };
  const selectBoardGeometryPoint=(item:Item,renderedIndex:number,created?:Item)=>{
    const state=boardGeometryMode?.id===item.id?boardGeometryMode:null;
    const mode=state?.mode??"move";
    if(mode==="move")return;
    const latest=editableBoardGeometry(item);if(!latest)return;
    const original=created??latest;
    const picked=resolveBoardGeometrySelection((created??item).graphPoints??[],original.graphPoints??[],[renderedIndex]);
    const current=selectedBoardGeometryPoints(original);
    if(!picked||!current){cancelBoardGeometrySelection(latest,mode);return;}
    const index=picked[0];
    if(mode==="point"){
      if(original.graphFigureId==="free"&&freeSketchClosingIndex({
        figureId:"free",points:original.graphPoints??[],segments:original.graphSegments??[],
        polygons:original.graphPolygons??[],circles:original.graphCircles??[],freePathStart:original.graphFreePathStart
      })===index){
        updateBoardGeometry(latest,{item:closeFreeSketchBoard(original)});
      }
      return;
    }
    if(current.includes(index)){
      if(mode==="polygon"&&index===current[0]&&current.length>=3){
        if(updateBoardGeometry(latest,linkBoardGeometry(original,"polygon",current)))
          rememberBoardGeometrySelection(original,mode,[]);
      }else if(mode==="measure"){
        rememberBoardGeometrySelection(original,mode,current.filter(i=>i!==index));
      }else setBoardGeometryError("Эта точка уже выбрана. Отмените последнюю или выберите другую.");
      return;
    }
    const next=[...current,index];
    if(next.length>20){setBoardGeometryError("Не более 20 вершин в одном построении.");return}
    if(mode==="measure"||mode==="polygon"){
      if(original!==latest)commit(itemsRef.current.map(v=>v.id===item.id?original:v));
      rememberBoardGeometrySelection(original,mode,next);setBoardGeometryError("");return;
    }
    const needed=mode==="angle"?3:2;
    if(next.length<needed){
      if(original!==latest)commit(itemsRef.current.map(v=>v.id===item.id?original:v));
      rememberBoardGeometrySelection(original,mode,next);setBoardGeometryError("");return;
    }
    if(updateBoardGeometry(latest,linkBoardGeometry(original,mode,next)))
      rememberBoardGeometrySelection(original,mode,[]);
  };
  const tapBoardGeometryBlank=(item:Item,x:number,y:number)=>{
    const mode=activeBoardGeometryMode(item);
    if(mode==="move")return;
    const latest=editableBoardGeometry(item);if(!latest)return;
    if(!selectedBoardGeometryPoints(latest)){cancelBoardGeometrySelection(latest,mode);return;}
    const created=mode==="point"&&item.graphFigureId==="free"?
      {item:appendFreeSketchBoard(latest,x,y)}:addBoardGeometryPoint(latest,x,y);
    if(created.error){setBoardGeometryError(created.error);return}
    if(mode==="point"){updateBoardGeometry(latest,created);return}
    selectBoardGeometryPoint(latest,(created.item.graphPoints??[]).length-1,created.item);
  };
  const applyBoardGeometrySelection=(item:Item,mode:"horizontal"|"vertical"|"distance"|"angle",value?:number)=>{
    const latest=editableBoardGeometry(item);if(!latest)return;
    const selected=selectedBoardGeometryPoints(latest),active=activeBoardGeometryMode(item);
    if(!selected){cancelBoardGeometrySelection(latest,active);return;}
    const result=adjustBoardGeometry(latest,selected,mode,value);
    if(updateBoardGeometry(latest,result))rememberBoardGeometrySelection(result.item,active,selected);
  };
  const constrainBoardGeometrySelection=(item:Item,mode:"horizontal"|"vertical"|"distance",value?:number)=>{
    const latest=editableBoardGeometry(item);if(!latest)return;
    const selected=selectedBoardGeometryPoints(latest),active=activeBoardGeometryMode(item);
    if(!selected){cancelBoardGeometrySelection(latest,active);return;}
    const result=constrainBoardGeometry(latest,selected,mode,value);
    if(updateBoardGeometry(latest,result))rememberBoardGeometrySelection(result.item,active,selected);
  };

  const openFormulaEditor = (item: Item) => {
    // Legacy edits are based on the durable object, not another participant's
    // unconfirmed preview. Keep the existing staged creation path available.
    item=itemsRef.current.find(candidate=>candidate.id===item.id)??item;
    if (!canEdit || structurallyLockedForStudent(item)) return;
    if (item.kind !== "formula" || item.locked) return;
    if (editing) finishEdit();
    aiNativeDraftFence.current=null;modalEditorBase.current=item;
    setScalarModalError(null);
    setSelected(pendingMathItem?.id===item.id?[]:[item.id]);
    setTool("select");
    setFormulaEditorId(item.id);
    setFormulaDraft(formulaModalDraft(item));
    setFormulaPaletteTab("basic");
  };

  const failScalarModal=(id:string,message:string)=>{
    const detail=message+" Черновик оставлен открытым. Скопируйте текст перед выходом.";
    setScalarModalError({id,message:detail});setNotice(detail);return false as const;
  };
  const submitLegacyScalarModal=(id:string,kind:"formula"|"frame",patch:Partial<Item>,pending?:Item)=>{
    if(!canEdit||!membershipCanSend()||boardResumePendingRef.current)
      return failScalarModal(id,"Сохранение сейчас недоступно.");
    const base=modalEditorBase.current;
    const latest=itemsRef.current.find(item=>item.id===id);
    if(!base||base.id!==id||base.kind!==kind||(!latest&&!pending)||
       (latest&&latest.kind!==kind))return failScalarModal(id,"Объект изменён или удалён другим участником.");
    const target=latest??pending!;
    if(target.locked||structurallyLockedForStudent(target))
      return failScalarModal(id,"Объект заблокирован или защищён преподавателем.");
    const next=latest?mergeModalPatch(latest,patch):{...target,...patch};
    // An untouched modal must not produce a phantom save/undo entry. When
    // another participant already saved the same value it is also a no-op.
    if(latest&&Object.keys(patch).every(key=>Object.is(latest[key as keyof Item],next[key as keyof Item])))return "unchanged" as const;
    commit(latest?itemsRef.current.map(item=>item.id===id?next:item):[...itemsRef.current,next]);
    // Legacy commit is synchronous locally, but may decline the mutation
    // (role, ownership, resume fence). Do not close or claim success in that case.
    const applied=itemsRef.current.find(item=>item.id===id&&item.kind===kind);
    if(!applied||Object.keys(patch).some(key=>!Object.is(applied[key as keyof Item],next[key as keyof Item])))
      return failScalarModal(id,"Изменение не принято локально.");
    return "applied" as const;
  };
  const nativeDraftTargetCurrent=(id:string,kind:NativeDraft["kind"],base:Item|null)=>{
    const latest=itemsRef.current.find(item=>item.id===id);
    const pending=pendingMathItem?.id===id?pendingMathItem:pendingStudyItem?.id===id?pendingStudyItem:null;
    const rendered=renderedObjectResponseTarget(committedDisplayItems,remoteLiveItems,remoteObjectPoses,id);
    return !!(canEdit&&!isStudent&&roleCapabilities.canUseTeacherTools&&!demoMode&&membershipCanSend()&&!saveBlocked&&!boardResumePendingRef.current&&!layoutEditing&&!presentation&&
      !tableSaveInFlight.current&&!checklistSaving.current&&agentEditorEvidence.current.includes(id)&&agentEditorEvidence.current.length===1&&base&&base.id===id&&base.kind===kind&&!base.locked&&
      (latest?latest.kind===kind&&!latest.locked&&!latest.hidden&&!structurallyLockedForStudent(latest)&&!remoteEditorFor(id)&&!!rendered&&!rendered.locked&&!rendered.hidden&&JSON.stringify(latest)===JSON.stringify(base)&&JSON.stringify(rendered)===JSON.stringify(latest)&&agentSelectionRef.current.length===1&&agentSelectionRef.current[0]===id:
      !!pending&&pending.kind===kind&&pending===base));
  };
  const aiNativeSaveAllowed=(id:string,kind:NativeDraft["kind"])=>{
    const fence=aiNativeDraftFence.current;
    if(!fence)return true;
    if(fence.base===modalEditorBase.current&&fence.id===id&&fence.epoch===membershipWrite.current.epoch&&nativeDraftTargetCurrent(id,kind,fence.base))return true;
    setNotice("Объект или права изменились после команды помощника. Черновик оставлен открытым.");
    return false;
  };
  const submitLegacyFormulaDraft=()=>{
    if(!formulaEditorId||!formulaDraft)return "unchanged" as const;
    if(!aiNativeSaveAllowed(formulaEditorId,"formula"))return false as const;
    const base=modalEditorBase.current;
    const pending=pendingMathItem?.kind==="formula"&&pendingMathItem.id===formulaEditorId?pendingMathItem:undefined;
    if(!base||base.id!==formulaEditorId||base.kind!=="formula")
      return failScalarModal(formulaEditorId,"Исходная формула больше недоступна.");
    return submitLegacyScalarModal(formulaEditorId,"formula",pending?normalizedFormulaDraft(formulaDraft):formulaModalPatch(base,formulaDraft),pending);
  };

  const closeFormulaEditor = (save = true) => {
    if (save && formulaEditorId && formulaDraft && pendingMathItem?.id!==formulaEditorId) {
      {if(!submitLegacyFormulaDraft())return false;}
    }
    setFormulaEditorId(null);
    setFormulaDraft(null);
    setPendingMathItem(null);
    setScalarModalError(null);
    return true;
  };

  const saveFormulaEditor = () => {
    if (!formulaEditorId || !formulaDraft) { closeFormulaEditor(); return; }
    const textValue = formulaDraft.text.slice(0, 10000);
    {
      const result=submitLegacyFormulaDraft();if(!result)return;
      if(textValue.trim()){
        const history=[textValue,...formulaHistory.filter(value=>value!==textValue)].slice(0,12);
        setFormulaHistory(history);
        try{if(!demoMode)localStorage.setItem("onlinerepetitor.formula-history.v54",JSON.stringify(history));}catch{/* History is optional, not a save fence. */}
      }
      closeFormulaEditor(false);if(result==="applied")setNotice("Изменения формулы приняты локально");return;
    }






  };

  const insertFormulaSnippet = (rawSnippet: string, replaceAll = false) => {
    if (!formulaDraft) return;
    const input = formulaInput.current;
    const start = replaceAll ? 0 : (input?.selectionStart ?? formulaDraft.text.length);
    const end = replaceAll ? formulaDraft.text.length : (input?.selectionEnd ?? start);
    const openMark = rawSnippet.indexOf("⟦"), closeMark = rawSnippet.indexOf("⟧");
    const cleaned = rawSnippet.replace("⟦", "").replace("⟧", "");
    let selectStart = start + cleaned.length, selectEnd = selectStart;
    if (openMark >= 0 && closeMark > openMark) {
      selectStart = start + openMark;
      selectEnd = start + closeMark - 1;
    }
    const nextText = replaceAll ? cleaned : formulaDraft.text.slice(0, start) + cleaned + formulaDraft.text.slice(end);
    setFormulaDraft({ ...formulaDraft, text: nextText });
    window.setTimeout(() => {
      formulaInput.current?.setSelectionRange(selectStart, selectEnd);
    }, 0);
  };

  const pasteFormulaSource = async () => {
    if(!formulaDraft||!formulaEditorId)return;
    const retry="Редактор или права на доску изменились. Буфер обмена не изменён; повторите вставку.";
    if(!canEdit||!membershipCanSend()){setNotice(retry);return;}
    const origin=modalEditorBase.current,input=formulaInput.current;
    try{
      const value=(await navigator.clipboard.readText()).slice(0,10000);
      if(!boardMounted.current)return;
      // The asynchronous clipboard result belongs to this editor instance
      // and permission generation, not a later re-opened formula.
      if(!canEdit||!membershipCanSend()||modalEditorBase.current!==origin||formulaInput.current!==input){
        setNotice(retry);return;
      }
      if(!value.trim()){setNotice("Буфер обмена пуст");return;}
      setFormulaDraft(current=>current?{...current,text:value}:current);
    }catch{if(boardMounted.current)setNotice("Браузер не дал прочитать буфер обмена")}
  };
  const copyFormulaSource = async () => {
    if (!formulaDraft) return;
    try {
      await navigator.clipboard.writeText(formulaDraft.text);
      setNotice("Запись формулы скопирована");
    } catch {
      setNotice("Не удалось скопировать формулу");
    }
  };

  const openTableEditor = (item: Item) => {
    if(!canEdit||!membershipCanSend())return;
    if (item.kind !== "table" || item.locked || !canEditTable || tableSaveInFlight.current) return;

    // The rendered object may contain another participant's live preview.
    // Edit only the durable local model, never use that preview as a CAS base.
    const committed=itemsRef.current.find(candidate=>candidate.id===item.id);
    if(legacyTableIdentity&&(!committed||committed.kind!=="table"||committed.locked))return;
    if(committed)item=committed;
    aiNativeDraftFence.current=null;modalEditorBase.current=item;
    const grid=readTableGrid(item);
    if(!grid)return;
    const {tableRows:rows,tableCols:cols,tableCells:cells}=grid;
    const identified=legacyTableIdentity?identifyTableGrid(grid):null;
    setSelected([item.id]);
    setTableEditorId(item.id);
    setTableModalConflict(null);
    setTableDraft({rows,cols,cells:[...cells],...(identified?{rowIds:[...identified.tableRowIds],colIds:[...identified.tableColIds]}:{}),header:item.tableHeader!==false,fontSize:item.fontSize??13,align:item.tableAlign??"left",stripe:item.tableStripe===true,compact:item.tableCompact===true});

  };

  const resizeTableDraft = (rowsDelta: number, colsDelta: number) => {
    setTableDraft((current) => {
      if (!current) return current;
      const rows = Math.max(1, Math.min(20, current.rows + rowsDelta));
      const cols = Math.max(1, Math.min(12, current.cols + colsDelta));
      const cells = Array.from({ length: rows * cols }, (_, index) => {
        const row = Math.floor(index / cols), col = index % cols;
        return row < current.rows && col < current.cols ? current.cells[row * current.cols + col] ?? "" : "";
      });
      const resizeIds=(ids:string[]|undefined,count:number)=>ids?Array.from({length:count},(_,i)=>ids[i]??createId()):undefined;
      return {...current,rows,cols,cells,rowIds:resizeIds(current.rowIds,rows),colIds:resizeIds(current.colIds,cols)};
    });
  };

  const addTableRowAt = (at: number) => setTableDraft((current) => {
    if (!current || current.rows >= 20) return current;
    const row = Math.max(0, Math.min(current.rows, at));
    const cells = [...current.cells];
    cells.splice(row * current.cols, 0, ...Array(current.cols).fill(""));
    return {...current,rows:current.rows+1,cells,rowIds:current.rowIds?[...current.rowIds.slice(0,row),createId(),...current.rowIds.slice(row)]:undefined};
  });
  const removeTableRowAt = (at: number) => setTableDraft((current) => {
    if (!current || current.rows <= 1) return current;
    const row = Math.max(0, Math.min(current.rows - 1, at));
    const cells = [...current.cells];
    cells.splice(row * current.cols, current.cols);
    return {...current,rows:current.rows-1,cells,rowIds:current.rowIds?.filter((_,i)=>i!==row)};
  });
  const addTableColAt = (at: number) => setTableDraft((current) => {
    if (!current || current.cols >= 12) return current;
    const col = Math.max(0, Math.min(current.cols, at));
    const nextCols = current.cols + 1;
    const cells = Array.from({ length: current.rows * nextCols }, (_, index) => {
      const row = Math.floor(index / nextCols), nextCol = index % nextCols;
      if (nextCol === col) return "";
      const oldCol = nextCol > col ? nextCol - 1 : nextCol;
      return current.cells[row * current.cols + oldCol] ?? "";
    });
    return {...current,cols:nextCols,cells,colIds:current.colIds?[...current.colIds.slice(0,col),createId(),...current.colIds.slice(col)]:undefined};
  });
  const removeTableColAt = (at: number) => setTableDraft((current) => {
    if (!current || current.cols <= 1) return current;
    const col = Math.max(0, Math.min(current.cols - 1, at));
    const nextCols = current.cols - 1;
    const cells = Array.from({ length: current.rows * nextCols }, (_, index) => {
      const row = Math.floor(index / nextCols), nextCol = index % nextCols;
      const oldCol = nextCol >= col ? nextCol + 1 : nextCol;
      return current.cells[row * current.cols + oldCol] ?? "";
    });
    return {...current,cols:nextCols,cells,colIds:current.colIds?.filter((_,i)=>i!==col)};
  });

  const copyTableTsv = async () => { if(!tableDraft)return; const value=Array.from({length:tableDraft.rows},(_,r)=>Array.from({length:tableDraft.cols},(_,c)=>tableDraft.cells[r*tableDraft.cols+c]??"").map(v=>v.replace(/\t/g," ").replace(/\r?\n/g," ")).join("\t")).join("\n"); try{await navigator.clipboard.writeText(value);setNotice("Таблица скопирована как TSV")}catch{setNotice("Не удалось скопировать таблицу")} };
  const pasteTableTsv = async () => { if(!tableDraft)return; const origin=modalEditorBase.current;try{const raw=await navigator.clipboard.readText(),lines=raw.replace(/\r/g,"").split("\n").filter((line,i,a)=>line.length>0||i<a.length-1),matrix=lines.map(line=>line.split("\t"));if(!matrix.length||!matrix.some(row=>row.some(cell=>cell.trim()))){setNotice("В буфере нет табличных данных");return}const rows=Math.min(20,matrix.length),cols=Math.min(12,Math.max(1,...matrix.map(row=>row.length))),cells=Array.from({length:rows*cols},(_,i)=>(matrix[Math.floor(i/cols)]?.[i%cols]??"").slice(0,2000));if(!membershipCanSend()||modalEditorBase.current!==origin)return;setTableDraft(current=>current?{...current,rows,cols,cells,rowIds:current.rowIds?Array.from({length:rows},()=>createId()):undefined,colIds:current.colIds?Array.from({length:cols},()=>createId()):undefined}:current);setNotice(`Вставлена таблица ${rows}×${cols}`)}catch{setNotice("Браузер не дал прочитать буфер обмена")} };
  const tablePatch=(draft:TableDraft,base:Item|null):Partial<Item>=>{
    const grid={tableRows:draft.rows,tableCols:draft.cols,tableCells:draft.cells.map(cell=>cell.slice(0,2000))};
    const original=readTableGrid(base);
    // Merely opening a legacy table or changing its style must not create
    // a synthetic structural edit. IDs first persist with actual grid edits.
    const identified=original?identifyTableGrid(original):null;
    const changed=!identified||JSON.stringify([grid.tableRows,grid.tableCols,grid.tableCells,draft.rowIds,draft.colIds])!==
      JSON.stringify([identified.tableRows,identified.tableCols,identified.tableCells,identified.tableRowIds,identified.tableColIds]);
    return {...grid,...(legacyTableIdentity&&draft.rowIds&&draft.colIds&&(changed||original?.tableRowIds)?
      {tableRowIds:draft.rowIds,tableColIds:draft.colIds}:{}),
      tableHeader:draft.header,fontSize:Math.max(9,Math.min(32,Math.round(draft.fontSize))),
      tableAlign:draft.align,tableStripe:draft.stripe,tableCompact:draft.compact};
  };
  const saveTableEditor = () => {
    if(tableEditorId&&!aiNativeSaveAllowed(tableEditorId,"table"))return;
    // The role-transition capture owns an open form once its epoch closes.
    // Do not save/close it through a stale event handler before the capture.
    if(!membershipCanSend())return;
    if(!canEditTable){
      // A revoked role must not trap a participant in an editor whose
      // X/Escape actions use this same close/save entry point.

      modalEditorBase.current=null;
      setTableEditorId(null);setTableDraft(null);
      setNotice("Изменять учебную таблицу может преподаватель");return;
    }
    if(tableSaveInFlight.current)return;
    if (!tableEditorId || !tableDraft) { setTableEditorId(null); setTableDraft(null); return; }

    const base=modalEditorBase.current,latest=itemsRef.current.find(item=>item.id===tableEditorId);
    if(!base||base.id!==tableEditorId)return;
    const patch=tablePatch(tableDraft,base);
    const conflict=legacyTableIdentity?tableGridConflict(base,{...base,...patch},latest):null;
    if(conflict||!latest||latest.kind!=="table"||latest.locked){
      const archived=conflict?rememberTableConflicts([conflict]):false;
      setTableModalConflict({id:tableEditorId,archived,message:conflict?
        archived?"Таблица изменилась одновременно. Ваш черновик сохранён отдельно; исходный текст не заменён.":
          "Таблица изменилась одновременно. Не удалось сохранить резервную копию; черновик оставлен открытым.":
        "Таблица удалена или заблокирована другим участником. Черновик оставлен открытым."});
      return;
    }
    const expected=mergeModalPatch(latest,patch);
    if(!commit(itemsRef.current.map(item=>item.id===tableEditorId?expected:item))&&JSON.stringify(latest)!==JSON.stringify(expected)){
      setNotice("Изменение не принято локально. Черновик оставлен открытым.");return;
    }
    const applied=itemsRef.current.find(item=>item.id===tableEditorId);
    if(!applied||Object.keys(patch).some(key=>JSON.stringify(applied[key as keyof Item])!==JSON.stringify(expected[key as keyof Item]))){setNotice("Не удалось подтвердить таблицу локально. Черновик оставлен открытым.");return;}
    setTableModalConflict(null);
    setTableEditorId(null);
    setTableDraft(null);
    setNotice(JSON.stringify(latest)===JSON.stringify(expected)?"Таблица не изменена":"Изменения таблицы приняты локально");
  };

  const studyDurableItem=(item:Item)=>{
    const stored=itemsRef.current.find(candidate=>candidate.id===item.id);
    return stored?.kind===item.kind&&!stored.locked?stored:undefined;
  };
  const studyModalCanSave=(id:string,patch:Partial<Item>)=>{
    if(!membershipCanSend())return false;
    const base=modalEditorBase.current,latest=itemsRef.current.find(item=>item.id===id);
    if(!base||base.id!==id)return false;
    const proposed={...base,...patch};
    const conflict=studyEditorConflict(base,proposed,latest);
    const stale=latest?collectStudyEditorConflicts([base],[proposed],[latest]).staleResponses:0;
    if(conflict||stale||!latest||latest.kind!==base.kind||latest.locked){
      const archived=conflict?rememberStudyConflicts([conflict]):false;
      setStudyModalConflict({id,archived,draft:conflict,message:conflict?
        archived?"Задание изменилось одновременно. Ваш черновик сохранён отдельно; чужая версия не заменена.":
          "Задание изменилось. Резервную копию сохранить не удалось; черновик оставлен открытым.":
        stale?"Задание изменилось. Отметки к старым пунктам не перенесены; откройте актуальную версию.":
          "Задание удалено или заблокировано другим участником. Черновик оставлен открытым."});
      return false;
    }
    setStudyModalConflict(null);return true;
  };
  const checklistPatch=(draft:ChecklistDraft,cleanItems=draft.items,cleanDone=draft.done,ids=draft.entryIds):Partial<Item>=>{
    const base=modalEditorBase.current;
    const items=cleanItems.length?cleanItems:["Новый пункт"],done=items.map((_,i)=>cleanDone[i]===true);
    const changed=!base||JSON.stringify(base.checklistItems)!==JSON.stringify(items)||
      JSON.stringify(checklistAddresses(base.checklistItems??[] ,base.checklistEntryIds))!==JSON.stringify(ids);
    return {text:draft.title.slice(0,200),checklistItems:items,checklistDone:done,
      ...(legacyStudyIdentity&&ids?.length===items.length&&(changed||base?.checklistEntryIds)?{checklistEntryIds:ids}:{}),
      fontSize:Math.max(10,Math.min(32,Math.round(draft.fontSize))),color:draft.color};
  };
  const quizPatch=(draft:NonNullable<typeof quizDraft>):Partial<Item>=>{
    const base=modalEditorBase.current,rawOptions=draft.options.slice(0,8).map(value=>value.slice(0,2000));
    const options=rawOptions.length>=2?rawOptions:[rawOptions[0]??"Вариант 1","Вариант 2"];
    const text=draft.question.slice(0,2000),quizCorrect=Math.max(0,Math.min(options.length-1,Math.round(draft.correct)));
    const sourceChanged=!base||base.kind!=="quiz"||base.text!==text||
      JSON.stringify(base.quizOptions)!==JSON.stringify(options)||base.quizCorrect!==quizCorrect;
    return {text,quizOptions:options,quizCorrect,quizExplanation:draft.explanation.slice(0,5000),
      fontSize:Math.max(10,Math.min(32,Math.round(draft.fontSize))),color:draft.color,
      ...(sourceChanged?{quizSelected:undefined,quizRevealed:false}:{})};
  };
  const flashcardPatch=(draft:NonNullable<typeof flashcardDraft>):Partial<Item>=>{
    const base=modalEditorBase.current,text=draft.front.slice(0,5000),flashcardBack=draft.back.slice(0,5000);
    const sourceChanged=!base||base.kind!=="flashcard"||base.text!==text||base.flashcardBack!==flashcardBack;
    return {text,flashcardBack,fontSize:Math.max(10,Math.min(48,Math.round(draft.fontSize))),color:draft.color,
      ...(sourceChanged?{flashcardFlipped:false,flashcardMastery:undefined}:{})};
  };
  const openChecklistEditor = (item: Item) => {
    if(!canEdit||!membershipCanSend()||structurallyLockedForStudent(item))return;
    if(item.kind!=="checklist"||item.locked||!canEditChecklist||checklistSaving.current)return;
    {const durable=studyDurableItem(item);if(!durable)return;item=durable;}
    aiNativeDraftFence.current=null;modalEditorBase.current=item;setStudyModalConflict(null);
    const entries = item.checklistItems?.length ? [...item.checklistItems] : ["Новый пункт"];
    const done = entries.map((_, index) => item.checklistDone?.[index] === true);
    setSelected([item.id]);
    setChecklistEditorId(item.id);
    setChecklistDraft({title:item.text||"Чек-лист",items:entries,done,
      ...(legacyStudyIdentity?{entryIds:checklistAddresses(entries,item.checklistEntryIds)}:{}),fontSize:item.fontSize??15,color:item.color??"#5355c9"});
  };

  const saveChecklistEditor = () => {
    if(checklistEditorId&&!aiNativeSaveAllowed(checklistEditorId,"checklist"))return;
    if(!membershipCanSend())return;
    if(!canEditChecklist){setNotice("Изменять структуру задания может преподаватель");return;}
    if(checklistSaving.current)return;
    if (!checklistEditorId || !checklistDraft) { setChecklistEditorId(null); setChecklistDraft(null); return; }
    const rows = checklistDraft.items.slice(0, 40).map((value,index) => ({text:value.slice(0, 2000),done:checklistDraft.done[index]===true}));
    // New draft rows are placeholders until filled. Do not leave an unused
    // trailing row on a newly created checklist (especially after an IME
    // transition). Existing checklists retain deliberately empty entries.
    if(pendingStudyItem?.id===checklistEditorId){
      while(rows.length>1&&!rows[rows.length-1].text.trim()&&!rows[rows.length-1].done)rows.pop();
    }
    const cleanItems = rows.map(row=>row.text);
    const cleanDone = rows.map(row=>row.done);
    const cleanIds=checklistDraft.entryIds?.slice(0,rows.length);
    if(pendingStudyItem?.id===checklistEditorId && (!checklistDraft.title.trim()||!cleanItems.some(x=>x.trim()))){
      setNotice("Введите название и хотя бы один пункт чек-листа");return;
    }
    const original=pendingStudyItem?.id===checklistEditorId?pendingStudyItem:null;

    const patch=checklistPatch(checklistDraft,cleanItems,cleanDone,cleanIds);
    if(!original&&!studyModalCanSave(checklistEditorId,patch))return;
    const source=original?[...itemsRef.current,original]:itemsRef.current;
    const target=source.find(item=>item.id===checklistEditorId);
    if(!target)return;
    const expected=original?{...target,...patch}:mergeModalPatch(target,patch);
    if(!commit(source.map(item=>item.id===checklistEditorId?expected:item))&&(original||JSON.stringify(target)!==JSON.stringify(expected))){setNotice("Изменение не принято локально. Черновик оставлен открытым.");return;}
    const applied=itemsRef.current.find(item=>item.id===checklistEditorId);
    if(!applied||Object.keys(patch).some(key=>JSON.stringify(applied[key as keyof Item])!==JSON.stringify(expected[key as keyof Item]))){setNotice("Изменение не подтверждено локально. Черновик оставлен открытым.");return;}
    if(original){setSelected([original.id]);setPendingStudyItem(null)}
    setChecklistEditorId(null);
    setChecklistDraft(null);
    setNotice(!original&&JSON.stringify(target)===JSON.stringify(expected)?"Чек-лист без изменений":"Изменения чек-листа приняты локально");
  };

  const addChecklistRow=()=>setChecklistDraft(current=>current&&current.items.length<40?
    {...current,items:[...current.items,""],done:[...current.done,false],entryIds:current.entryIds?[...current.entryIds,createId()]:undefined}:current);
  const changeChecklistPrompt=(indexValue:number,value:string)=>setChecklistDraft(current=>{
    if(!current||current.items[indexValue]===value||indexValue<0||indexValue>=current.items.length)return current;
    return {...current,items:current.items.map((row,i)=>i===indexValue?value:row),
      ...(current.entryIds?{entryIds:current.entryIds.map((id,i)=>i===indexValue?createId():id),
        done:current.done.map((mark,i)=>i===indexValue?false:mark)}:{})};
  });
  const removeChecklistRow = (indexValue: number) => setChecklistDraft((current) => {
    if (!current || current.items.length <= 1) return current;
    return {...current,items:current.items.filter((_,i)=>i!==indexValue),done:current.done.filter((_,i)=>i!==indexValue),
      entryIds:current.entryIds?.filter((_,i)=>i!==indexValue)};
  });

  const openQuizEditor = (item: Item) => {
    if(!canEdit||!membershipCanSend()||structurallyLockedForStudent(item))return;
    if(item.kind!=="quiz"||item.locked||!canEditChecklist||checklistSaving.current)return;
    {const durable=studyDurableItem(item);if(!durable)return;item=durable;}
    aiNativeDraftFence.current=null;modalEditorBase.current=item;setStudyModalConflict(null);
    const options = item.quizOptions?.length ? [...item.quizOptions] : ["Вариант 1", "Вариант 2"];
    setSelected([item.id]);
    setQuizEditorId(item.id);
    setQuizDraft({
      question: item.text || "Вопрос",
      options,
      correct: Math.max(0, Math.min(options.length - 1, item.quizCorrect ?? 0)),
      explanation: item.quizExplanation ?? "",
      fontSize: item.fontSize ?? 15,
      color: item.color ?? "#5355c9",
    });
  };

  const saveQuizEditor = () => {
    if(quizEditorId&&!aiNativeSaveAllowed(quizEditorId,"quiz"))return;
    if(!membershipCanSend())return;
    if(checklistSaving.current)return;
    if(!canEditChecklist){setNotice("Изменять структуру задания может преподаватель");return;}
    if (!quizEditorId || !quizDraft) { setQuizEditorId(null); setQuizDraft(null); return; }
    const options = quizDraft.options.slice(0, 8).map((value) => value.slice(0, 2000));
    if(pendingStudyItem?.id===quizEditorId && (!quizDraft.question.trim()||options.length<2||options.some(x=>!x.trim()))){
      setNotice("Напишите вопрос и минимум два непустых варианта ответа");return;
    }
    const original=pendingStudyItem?.id===quizEditorId?pendingStudyItem:null;

    const patch=quizPatch(quizDraft);
    if(!original&&!studyModalCanSave(quizEditorId,patch))return;
    const source=original?[...itemsRef.current,original]:itemsRef.current;
    const target=source.find(item=>item.id===quizEditorId);
    if(!target)return;
    const expected=original?{...target,...patch}:mergeModalPatch(target,patch);
    if(!commit(source.map(item=>item.id===quizEditorId?expected:item))&&(original||JSON.stringify(target)!==JSON.stringify(expected))){setNotice("Изменение не принято локально. Черновик оставлен открытым.");return;}
    const applied=itemsRef.current.find(item=>item.id===quizEditorId);
    if(!applied||Object.keys(patch).some(key=>JSON.stringify(applied[key as keyof Item])!==JSON.stringify(expected[key as keyof Item]))){setNotice("Изменение не подтверждено локально. Черновик оставлен открытым.");return;}
    if(original){setSelected([original.id]);setPendingStudyItem(null)}
    setQuizEditorId(null);
    setQuizDraft(null);
    setNotice(!original&&JSON.stringify(target)===JSON.stringify(expected)?"Мини-тест без изменений":"Изменения мини-теста приняты локально");
  };

  const addQuizOption = () => setQuizDraft((current) => current && current.options.length < 8 ? { ...current, options: [...current.options, ""] } : current);
  const removeQuizOption = (indexValue: number) => setQuizDraft((current) => {
    if (!current || current.options.length <= 2) return current;
    const options = current.options.filter((_, index) => index !== indexValue);
    const correct = current.correct === indexValue ? 0 : current.correct > indexValue ? current.correct - 1 : current.correct;
    return { ...current, options, correct: Math.max(0, Math.min(options.length - 1, correct)) };
  });
  const selectQuizAnswer = (item: Item, indexValue: number) => {
    if(!canEdit||!membershipCanSend()||item.kind!=="quiz"||item.locked||!Number.isInteger(indexValue))return;
    const durable=studyDurableItem(item);
    if(!durable||!legacyStudyActionMatches(durable,item)||indexValue<0||indexValue>=(durable.quizOptions?.length??0)){
      setNotice("Вопрос изменился. Ответьте по актуальной версии.");return;
    }

    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, quizSelected: indexValue, quizRevealed: false } : candidate));
  };
  const toggleQuizReveal = (item: Item) => {
    if(!canEdit||!membershipCanSend()||item.kind!=="quiz"||item.locked)return;
    const durable=studyDurableItem(item);
    if(!durable||!legacyStudyActionMatches(durable,item)){setNotice("Вопрос изменился. Повторите действие.");return;}
    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, quizRevealed: !item.quizRevealed } : candidate));
  };
  const resetQuizAnswer = (item: Item) => {
    if(!canEdit||!membershipCanSend()||item.kind!=="quiz"||item.locked)return;
    const durable=studyDurableItem(item);
    if(!durable||!legacyStudyActionMatches(durable,item)){setNotice("Вопрос изменился. Повторите действие.");return;}
    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, quizSelected: undefined, quizRevealed: false } : candidate));
  };

  const openFlashcardEditor = (item: Item) => {
    if(!canEdit||!membershipCanSend()||structurallyLockedForStudent(item))return;
    if(item.kind!=="flashcard"||item.locked||!canEditChecklist||checklistSaving.current)return;
    {const durable=studyDurableItem(item);if(!durable)return;item=durable;}
    aiNativeDraftFence.current=null;modalEditorBase.current=item;setStudyModalConflict(null);
    setSelected([item.id]);
    setFlashcardEditorId(item.id);
    setFlashcardDraft({ front: item.text || "Вопрос", back: item.flashcardBack ?? "Ответ", fontSize: item.fontSize ?? 18, color: item.color ?? "#5355c9" });
  };

  const saveFlashcardEditor = () => {
    if(flashcardEditorId&&!aiNativeSaveAllowed(flashcardEditorId,"flashcard"))return;
    if(!membershipCanSend())return;
    if(checklistSaving.current)return;
    if(!canEditChecklist){setNotice("Изменять структуру задания может преподаватель");return;}
    if (!flashcardEditorId || !flashcardDraft) { setFlashcardEditorId(null); setFlashcardDraft(null); return; }
    if(pendingStudyItem?.id===flashcardEditorId && (!flashcardDraft.front.trim()||!flashcardDraft.back.trim())){
      setNotice("Заполните вопрос и ответ на карточке");return;
    }
    const original=pendingStudyItem?.id===flashcardEditorId?pendingStudyItem:null;

    const patch=flashcardPatch(flashcardDraft);
    if(!original&&!studyModalCanSave(flashcardEditorId,patch))return;
    const source=original?[...itemsRef.current,original]:itemsRef.current;
    const target=source.find(item=>item.id===flashcardEditorId);
    if(!target)return;
    const expected=original?{...target,...patch}:mergeModalPatch(target,patch);
    if(!commit(source.map(item=>item.id===flashcardEditorId?expected:item))&&(original||JSON.stringify(target)!==JSON.stringify(expected))){setNotice("Изменение не принято локально. Черновик оставлен открытым.");return;}
    const applied=itemsRef.current.find(item=>item.id===flashcardEditorId);
    if(!applied||Object.keys(patch).some(key=>JSON.stringify(applied[key as keyof Item])!==JSON.stringify(expected[key as keyof Item]))){setNotice("Изменение не подтверждено локально. Черновик оставлен открытым.");return;}
    if(original){setSelected([original.id]);setPendingStudyItem(null)}
    setFlashcardEditorId(null); setFlashcardDraft(null); setNotice(!original&&JSON.stringify(target)===JSON.stringify(expected)?"Карточка без изменений":"Изменения карточки приняты локально");
  };

  const nativeDraftAssistant=(id:string,draft:NativeDraft)=>{
    if(!canEdit||isStudent||!roleCapabilities.canUseTeacherTools||demoMode)return null;
    return <BoardNativeDraftAssistant key={id} kind={draft.kind} apply={command=>{
      const base=modalEditorBase.current;
      if(!nativeDraftTargetCurrent(id,draft.kind,base))
        return "Объект изменился, скрыт или недоступен. Черновик не изменён.";
      const result=applyNativeDraftCommand(draft,command,createId);
      if(!result.ok)return result.message;
      if(JSON.stringify(result.draft)===JSON.stringify(draft))return "Черновик уже содержит это значение.";
      aiNativeDraftFence.current={base:base!,epoch:membershipWrite.current.epoch,id};
      const next=result.draft;
      switch(next.kind){
        case "formula":{const {kind,...fields}=next;setFormulaDraft(fields);break;}
        case "table":{const {kind,...fields}=next;setTableDraft(fields);break;}
        case "checklist":{const {kind,...fields}=next;setChecklistDraft(fields);break;}
        case "quiz":{const {kind,...fields}=next;setQuizDraft(fields);break;}
        case "flashcard":{const {kind,...fields}=next;setFlashcardDraft(fields);break;}
      }
      return "Изменён черновик текущего редактора. Нажмите «Сохранить» для штатного применения.";
    }}/>;
  };

  const lastModalLiveDraft=useRef<Item|null>(null);
  const lastModalLiveBase=useRef<Item|null>(null);
  const lastModalLiveFields=useRef<string[]>([]);
  const lastModalLiveTouched=useRef(new Set<string>());
  const lastModalLiveStatus=useRef<RealtimeStatus|null>(null);
  useEffect(()=>{
    if(!canEdit||!membershipCanSend()){
      lastModalLiveDraft.current=null;lastModalLiveBase.current=null;
      lastModalLiveFields.current=[];lastModalLiveTouched.current.clear();lastModalLiveStatus.current=null;
      return;
    }
    let id:string|null=null,patch:Partial<Item>|null=null;
    if(formulaEditorId&&formulaDraft){
      id=formulaEditorId;
      const origin=modalEditorBase.current;
      patch=(origin?.id===id&&origin.kind==="formula"?formulaModalPatch(origin,formulaDraft):null);
    }else if(tableEditorId&&tableDraft&&canCreateAssignments){
      id=tableEditorId;patch=tablePatch(tableDraft,modalEditorBase.current);
    }else if(checklistEditorId&&checklistDraft&&canCreateAssignments){
      id=checklistEditorId;patch=checklistPatch(checklistDraft);
    }else if(quizEditorId&&quizDraft&&canCreateAssignments){
      id=quizEditorId;patch=quizPatch(quizDraft);
    }else if(flashcardEditorId&&flashcardDraft&&canCreateAssignments){
      id=flashcardEditorId;patch=flashcardPatch(flashcardDraft);
    }
    // Assistant-authored definitions remain local draft data until explicit
    // native save. If ordinary edits were already previewed, restore just
    // their touched fields via the same native rollback below.
    if(id&&aiNativeDraftFence.current?.id===id){id=null;patch=null;}
    const previous=lastModalLiveDraft.current;
    const latest=id?getCurrentItemIndex(itemsRef.current).get(id):undefined;
    if(previous&&(!latest||previous.id!==latest.id)){
      const stored=getCurrentItemIndex(itemsRef.current).get(previous.id);
      if(stored){
        const rollback=boardModalDraftOps(stored,previous,stored,lastModalLiveFields.current,[...lastModalLiveTouched.current]);
        if(rollback.length)workChannel.current?.publishEdit(stored.id,rollback);
      }
      lastModalLiveDraft.current=null;lastModalLiveBase.current=null;lastModalLiveFields.current=[];lastModalLiveTouched.current.clear();
    }
    if(!latest||!patch||latest.locked)return;
    // When a formula field returns to its initial value, include only
    // previously published fields for rollback, never an untouched peer style.
    const fields=(latest.kind==="formula")?
      [...new Set([...Object.keys(patch),...lastModalLiveTouched.current])]:Object.keys(patch);
    const next=mergeModalPatch(latest,patch);
    const prior=previous?.id===latest.id?previous:undefined;
    const base=lastModalLiveBase.current;
    const changed=!prior||boardDraftLiveOps(prior,next).some(op=>fields.includes(String(op.path[0])));
    const rebased=!base||base.id!==latest.id||boardDraftLiveOps(base,latest).some(op=>fields.includes(String(op.path[0])));
    const reconnected=realtimeStatus==="online"&&lastModalLiveStatus.current!=="online";
    const ops=boardModalDraftOps(latest,prior,next,fields,[...lastModalLiveTouched.current]);
    if(ops.length&&(changed||rebased||reconnected)){
      for(const op of ops)lastModalLiveTouched.current.add(String(op.path[0]));
      workChannel.current?.publishEdit(latest.id,ops);
    }
    lastModalLiveDraft.current=next;lastModalLiveBase.current=latest;
    lastModalLiveFields.current=fields;lastModalLiveStatus.current=realtimeStatus;
    // Active unsaved drafts should not disappear after the receiver's 15 s
    // expiry, or after a packet lost to a revision race. Small snapshots
    // refresh at a modest rate; large drafts still save durably on completion.
    const refresh=boardModalDraftOps(latest,undefined,next,fields,[...lastModalLiveTouched.current]);
    if(!refresh.length||JSON.stringify(refresh).length>16000||!boardRealtimeAwake)return;
    const timer=setInterval(()=>{
      if(document.hidden||!boardMounted.current||!membershipCanSend())return;
      if(aiNativeDraftFence.current?.id===latest.id)return;
      const stored=itemsRef.current.find(item=>item.id===latest.id);
      if(!stored||stored.locked)return;
      const retry=boardModalDraftOps(stored,undefined,mergeModalPatch(stored,patch),fields,[...lastModalLiveTouched.current]);
      if(retry.length&&JSON.stringify(retry).length<=16000)workChannel.current?.publishEdit(stored.id,retry);
    },5000);
    return ()=>clearInterval(timer);
  },[membershipRenderEpoch,canEdit,canCreateAssignments,items,realtimeStatus,boardRealtimeAwake,formulaEditorId,formulaDraft,tableEditorId,tableDraft,checklistEditorId,checklistDraft,quizEditorId,quizDraft,flashcardEditorId,flashcardDraft]);

  // An educational task is a draft until Save, not a half-built board object.
  const currentStudyProposal=(id:string)=>{
    const base=modalEditorBase.current;if(!base||base.id!==id)return null;
    const patch=base.kind==="checklist"&&checklistDraft?checklistPatch(checklistDraft):
      base.kind==="quiz"&&quizDraft?quizPatch(quizDraft):base.kind==="flashcard"&&flashcardDraft?flashcardPatch(flashcardDraft):null;
    return patch?{base,proposed:{...base,...patch},latest:itemsRef.current.find(item=>item.id===id)}:null;
  };
  const studyConflictPanel=(id:string)=>studyModalConflict?.id===id?<div role="alert" style={{padding:8,background:"#fff0d6",color:"#562b00"}}>
    <p>{studyModalConflict.message}</p>
    {studyModalConflict.draft&&<button type="button" onClick={()=>{
      const current=currentStudyProposal(id),draft=current?studyEditorConflict(current.base,current.proposed,current.latest):null;
      downloadStudyRecovery([draft??studyModalConflict.draft!]);
    }}>Скачать черновик задания</button>}
    {studyModalConflict.archived&&<button type="button" onClick={()=>{
      if(!membershipCanSend())return;
      const current=currentStudyProposal(id);if(!current)return;
      const conflict=studyEditorConflict(current.base,current.proposed,current.latest);
      if(conflict&&!rememberStudyConflicts([conflict])){
        setStudyModalConflict({id,draft:conflict,archived:false,message:"Не удалось сохранить новый текст черновика. Скачайте его или освободите место."});return;
      }
      const latest=current.latest;
      if(latest&&!latest.locked&&latest.kind==="checklist")openChecklistEditor(latest);
      else if(latest&&!latest.locked&&latest.kind==="quiz")openQuizEditor(latest);
      else if(latest&&!latest.locked&&latest.kind==="flashcard")openFlashcardEditor(latest);
      else cancelStudyEditor(current.base.kind as "checklist"|"quiz"|"flashcard");
    }}>Закрыть черновик и открыть актуальное задание</button>}
  </div>:null;
  const cancelStudyEditor=(kind:"checklist"|"quiz"|"flashcard")=>{
    if(checklistSaving.current)return;
    setStudyModalConflict(null);
    if(kind==="checklist"){if(checklistSaving.current)return;setChecklistEditorId(null);setChecklistDraft(null)}
    if(kind==="quiz"){setQuizEditorId(null);setQuizDraft(null)}
    if(kind==="flashcard"){setFlashcardEditorId(null);setFlashcardDraft(null)}
    setPendingStudyItem(null);
  };
  const beginStudyCreation=(kind:"checklist"|"quiz"|"flashcard",point:Point)=>{
    if(!membershipCanSend())return;
    setStudyModalConflict(null);
    if(!canEditChecklist){setNotice("Создание заданий доступно преподавателю");return;}
    const size=kind==="quiz"?{width:380,height:310}:
      kind==="flashcard"?{width:360,height:250}:{width:340,height:260};
    const item:Item={
      id:createId(),kind,x:point.x-size.width/2,y:point.y-size.height/2,
      ...size,text:"",fontSize:kind==="flashcard"?18:15,color:"#5355c9"
    };
    aiNativeDraftFence.current=null;modalEditorBase.current=item;setPendingStudyItem(item);setSelected([]);setTool("select");
    if(kind==="checklist"){
      setChecklistEditorId(item.id);
      setChecklistDraft({title:"",items:[""],done:[false],...(legacyStudyIdentity?{entryIds:[createId()]}:{}),fontSize:15,color:"#5355c9"});
    }else if(kind==="quiz"){
      setQuizEditorId(item.id);
      setQuizDraft({question:"",options:["",""],correct:0,explanation:"",fontSize:15,color:"#5355c9"});
    }else{
      setFlashcardEditorId(item.id);
      setFlashcardDraft({front:"",back:"",fontSize:18,color:"#5355c9"});
    }
  };

  // One catalogue for desktop and mobile; all entries create the same
  // portable board objects as their original tools.
  const elementsCenter=():Point=>{
    const rect=board.current?.getBoundingClientRect();
    return {x:((rect?.width??900)/2-view.x)/view.zoom,y:((rect?.height??650)/2-view.y)/view.zoom};
  };
  const closeElementsMenu=()=>{setDesktopToolsExpanded(false);setMobileToolsOpen(false)};
  const createDataChart=()=>{
    if(!canEdit||!toolAllowedForRole("graph")){setNotice("Недостаточно прав для создания диаграммы");return}
    const p=elementsCenter();
    setChartEditorItem(markDetachedEditor({id:createId(),kind:"graph",graphFigureId:"lektrus-chart",
      text:"",x:p.x-240,y:p.y-170,width:480,height:340,
      chartStyle:"bar",chartEntries:[],color:"#4774d7"}));
    setSelected([]);setTool("select");closeElementsMenu();
  };
  const createSolidElement=(id:import("./lektrusSolid3d").SolidFigureId)=>{
    if(!canEdit||!toolAllowedForRole("graph")){setNotice("Недостаточно прав для создания 3D-фигуры");return}
    const p=elementsCenter(),item=makeMathPresetItem(id,p.x,p.y,createId());
    setPendingMathItem(item);setSelected([]);setTool("select");closeElementsMenu();
    openGraphEditor(item);
  };
  const insertSpecialSymbol=(glyph:string)=>{
    if(!canEdit||!toolAllowedForRole("text")){setNotice("Недостаточно прав для добавления символа");return}
    const p=elementsCenter();
    const item:Item={id:createId(),kind:"text",x:p.x-65,y:p.y-38,
      width:130,height:76,text:glyph,color:"#253a64",fontSize:44,
      textAlign:"center",fontWeight:"normal",fontStyle:"normal",
      textDecoration:"none",textList:"none",lineHeight:1.25};
    commit([...itemsRef.current,item]);setSelected([item.id]);setTool("select");
    closeElementsMenu();
  };
  const elementCatalogueProps={
    onTool:(id:"text"|"sticky"|"table"|"frame")=>{
      if(!canEdit||!toolAllowedForRole(id)){setNotice("Недостаточно прав для добавления объекта");return}
      finishEdit();setTool(id);closeElementsMenu();
    },
    onShape:(id:ShapeType)=>{
      if(!canEdit||!toolAllowedForRole("shape")){setNotice("Недостаточно прав для добавления фигуры");return}
      finishEdit();setShapeType(id);setTool("shape");closeElementsMenu();
    },
    onSolid:createSolidElement,
    onChart:createDataChart,
    onSymbol:insertSpecialSymbol,
    onConnector:(style:ConnectorStyle)=>{
      if(!canEdit||!toolAllowedForRole("connector")){setNotice("Недостаточно прав для добавления линии");return}
      finishEdit();setConnectorStyle(style);setTool("connector");closeElementsMenu();
    },
    canUseTool:(id:"text"|"sticky"|"table"|"frame"|"shape"|"connector"|"graph")=>toolAllowedForRole(id),
    renderIcon:(id:"text"|"sticky"|"table"|"frame")=><Icon name={id} size={20}/>
  };

  const flipFlashcard = (item: Item) => {
    if(!canEdit||!membershipCanSend()||item.kind!=="flashcard"||item.locked)return;
    const durable=studyDurableItem(item);
    if(!durable||!legacyStudyActionMatches(durable,item)){setNotice("Карточка изменилась. Повторите действие.");return;}

    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, flashcardFlipped: !item.flashcardFlipped } : candidate));
  };

  const studyItems = useMemo(() => {
    const quizItems: Item[] = [];
    const flashcardItems: Item[] = [];
    for (const item of items) {
      if (item.kind === "quiz") quizItems.push(item);
      else if (item.kind === "flashcard") flashcardItems.push(item);
    }
    const answeredQuizItems = quizItems.filter((item) => item.quizSelected != null);
    const checkedQuizItems = quizItems.filter((item) => item.quizRevealed && item.quizSelected != null);
    return {
      quizItems, flashcardItems, answeredQuizItems, checkedQuizItems,
      correctQuizItems: checkedQuizItems.filter((item) => item.quizSelected === item.quizCorrect),
      knownFlashcards: flashcardItems.filter((item) => item.flashcardMastery === "known").length,
      againFlashcards: flashcardItems.filter((item) => item.flashcardMastery === "again").length,
    };
  }, [items]);
  const { quizItems, flashcardItems, answeredQuizItems, checkedQuizItems, correctQuizItems, knownFlashcards, againFlashcards } = studyItems;
  const currentStudyCard = flashcardItems.length ? flashcardItems[Math.min(studyCardIndex, flashcardItems.length - 1)] : null;
  const checkQuizResults = () => {
    commit(itemsRef.current.map((item) => item.kind === "quiz" && item.quizSelected != null ? { ...item, quizRevealed: true } : item));
    setNotice("Результаты мини-теста проверены");
  };
  const resetAllQuizAnswers = () => {
    commit(itemsRef.current.map((item) => item.kind === "quiz" ? { ...item, quizSelected: undefined, quizRevealed: false } : item));
    setNotice("Ответы мини-теста сброшены");
  };
  const markStudyCard = (mastery: "again"|"known") => {
    if(!currentStudyCard||!canEdit||!membershipCanSend())return;
    const durable=studyDurableItem(currentStudyCard);
    if(!durable||!legacyStudyActionMatches(durable,currentStudyCard)){setNotice("Карточка изменилась. Повторите оценку.");return;}
    commit(itemsRef.current.map((item) => item.id === currentStudyCard.id ? { ...item, flashcardMastery: mastery, flashcardFlipped: false } : item));
    setStudyCardIndex((index) => flashcardItems.length ? (index + 1) % flashcardItems.length : 0);
  };
  const resetFlashcardProgress = () => {
    commit(itemsRef.current.map((item) => item.kind === "flashcard" ? { ...item, flashcardMastery: undefined, flashcardFlipped: false } : item));
    setStudyCardIndex(0);
    setNotice("Прогресс карточек сброшен");
  };

  const toggleCover = (item: Item) => {
    if (item.kind !== "cover" || item.locked || isStudent || !canEdit) return;
    const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
    if(!latest||latest.locked||latest.coverOpen!==item.coverOpen)return;
    commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, coverOpen: !item.coverOpen,...(item.coverOpen&&item.coverOpacity===0?{coverOpacity:1}:{}) } : candidate));
  };

  const openFrameNotesEditor = (frame: Item) => {
    frame=itemsRef.current.find(candidate=>candidate.id===frame.id)??frame;
    if (frame.kind !== "frame" || frame.locked || !canEditFrame) return;
    modalEditorBase.current=frame;
    setScalarModalError(null);
    setFrameNotesEditorId(frame.id);
    setFrameNotesDraft(frame.notes ?? "");
  };

  const saveFrameNotes = () => {
    if (!frameNotesEditorId) return;

    const base=modalEditorBase.current;
    if(!base||base.id!==frameNotesEditorId||base.kind!=="frame"){
      failScalarModal(frameNotesEditorId,"Исходный фрейм больше недоступен.");return;
    }
    const patch=frameNotesModalPatch(base,frameNotesDraft);
    const result=submitLegacyScalarModal(frameNotesEditorId,"frame",patch);if(!result)return;
    setScalarModalError(null);
    setFrameNotesEditorId(null);
    setFrameNotesDraft("");
    if(result==="applied")setNotice("Изменения заметок приняты локально");
  };

  const toggleSelectedCommentResolved = () => {
    if (!singleSelected || singleSelected.kind !== "comment" || singleSelected.locked) return;
    const nextResolved = !singleSelected.resolved;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, resolved: nextResolved } : item));
    setNotice(nextResolved ? "Комментарий отмечен решённым" : "Комментарий снова открыт");
  };

  const detachSelectedComment = () => {
    if (!singleSelected || singleSelected.kind !== "comment" || singleSelected.locked) return;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, commentTargetId: undefined } : item));
    setNotice("Комментарий отвязан от объекта");
  };

  const nextPresentationOrder = () => Math.max(-1, ...itemsRef.current.filter((item) => item.kind === "frame").map((item, index) => item.presentationOrder ?? index)) + 1;

  const openSaveTemplate=()=>{
    if(!canSaveTemplate)return;
    setTemplateTitle(title.slice(0,120));
    setTemplateDescription("");
    setTemplateCategory("");
    setTemplateError("");
    setSearchOpen(false);
    setTemplatesOpen(true);
  };
  const saveTemplate=async()=>{
    if(!canSaveTemplate||templateBusy||!templateTitle.trim())return;
    setTemplateBusy(true);setTemplateError("");
    try{

      await savePersonalBoardTemplate(authUser.id,boardSummary.id,templateTitle,templateDescription,templateCategory,currentDocument());
      setTemplatesOpen(false);setNotice("Шаблон сохранён в разделе «Шаблоны»");
    }catch(error){setTemplateError(error instanceof Error?error.message:"Не удалось сохранить шаблон")}
    finally{setTemplateBusy(false)}
  };

  const setSelectedFramePosition = (position: number) => {

    if (!singleSelected || singleSelected.kind !== "frame" || selectionLocked) return;
    const frames = itemsRef.current.filter(item => item.kind === "frame" && !item.hidden)
      .sort((a,b)=>(a.presentationOrder ?? itemsRef.current.indexOf(a))-(b.presentationOrder ?? itemsRef.current.indexOf(b)));
    const from = frames.findIndex(item=>item.id===singleSelected.id);
    if (from<0) return;
    const to=Math.max(0,Math.min(frames.length-1,Math.floor(position)-1));
    const [moving]=frames.splice(from,1);
    frames.splice(to,0,moving);
    const order=new Map(frames.map((item,index)=>[item.id,index]));
    commit(itemsRef.current.map(item=>order.has(item.id)?{...item,presentationOrder:order.get(item.id)}:item));
  };
  const toggleFrameFixation = () => {
    if (!singleSelected || singleSelected.kind !== "frame" || !canChangeObjectLocks) return;
    const locked=!singleSelected.locked;

    commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,locked}:item));
    setNotice(locked?"Фрейм зафиксирован":"Фрейм можно перемещать и изменять");
  };
  const moveSelectedFrameInPresentation = (direction: number) => {

    if (!singleSelected || singleSelected.kind !== "frame" || singleSelected.locked) return;
    const frames = itemsRef.current.filter((item) => item.kind === "frame" && !item.hidden).sort((a, b) => (a.presentationOrder ?? itemsRef.current.indexOf(a)) - (b.presentationOrder ?? itemsRef.current.indexOf(b)));
    const indexValue = frames.findIndex((frame) => frame.id === singleSelected.id);
    const otherIndex = indexValue + direction;
    if (indexValue < 0 || otherIndex < 0 || otherIndex >= frames.length) return;
    const a = frames[indexValue], b = frames[otherIndex];
    const aOrder = a.presentationOrder ?? indexValue;
    const bOrder = b.presentationOrder ?? otherIndex;
    commit(itemsRef.current.map((item) => item.id === a.id ? { ...item, presentationOrder: bOrder } : item.id === b.id ? { ...item, presentationOrder: aOrder } : item));
    setNotice(direction < 0 ? "Фрейм поднят в порядке показа" : "Фрейм опущен в порядке показа");
  };

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLocaleLowerCase("ru");
    if (!q) return [] as Item[];
    return items.filter((item) => {
      if (item.hidden) return false;
      return `${item.text} ${item.name ?? ""} ${(item.tableCells ?? []).join(" ")} ${(item.checklistItems ?? []).join(" ")} ${(item.quizOptions ?? []).join(" ")} ${item.quizExplanation ?? ""} ${item.flashcardBack ?? ""} ${itemLabel(item)}`.toLocaleLowerCase("ru").includes(q);
    });
  }, [items, searchQuery]);

  const focusItem = (item: Item) => {
    finishEdit();
    setTool("select");
    const family = item.groupId ? itemsRef.current.filter((candidate) => candidate.groupId === item.groupId) : [item];
    setSelected(family.map((candidate) => candidate.id));
    fitToBounds(boundsOf(family), 180);
  };

  const recolorSelected = (value: string) => {
    if (!selected.length || selectionLocked) return;
    commit(itemsRef.current.map((item) =>
      selected.includes(item.id) && (item.kind === "text" || item.kind === "sticky" || item.kind === "shape" || item.kind === "frame" || item.kind === "connector" || item.kind === "formula" || item.kind === "checklist" || item.kind === "quiz" || item.kind === "flashcard" || item.kind === "cover")
        ? { ...item, color: value }
        : item,
    ));
  };

  const fitSelectedFormula = () => {
    if (!singleSelected || singleSelected.kind !== "formula" || selectionLocked) return;
    const size = Math.max(12, Math.min(96, singleSelected.fontSize ?? 28));
    const plain = formulaToPlainText(singleSelected.text || "Формула");
    const lines = plain.split(/\n/);
    const longest = Math.max(1, ...lines.map((line) => line.length));
    const fractionBonus = (singleSelected.text.match(/\\frac/g) ?? []).length * size * .22;
    const rootBonus = (singleSelected.text.match(/\\sqrt/g) ?? []).length * size * .08;
    const width = Math.max(160, Math.min(960, longest * size * .58 + 48 + rootBonus));
    const height = Math.max(72, Math.min(520, lines.length * size * 1.55 + 38 + fractionBonus));
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, width, height } : item));
    setNotice("Размер формулы подогнан по содержимому");
  };

  const changeFontSize = (delta: number) => {
    if (!singleSelected || selectionLocked || (singleSelected.kind !== "text" && singleSelected.kind !== "sticky" && singleSelected.kind !== "formula" && singleSelected.kind !== "table" && singleSelected.kind !== "checklist" && singleSelected.kind !== "quiz" && singleSelected.kind !== "flashcard" && singleSelected.kind !== "cover")) return;
    const fallback = singleSelected.kind === "formula" ? 28 : singleSelected.kind === "table" ? 13 : singleSelected.kind === "checklist" || singleSelected.kind === "quiz" ? 15 : singleSelected.kind === "flashcard" ? 18 : singleSelected.kind === "cover" ? 17 : 20;
    const min = singleSelected.kind === "table" ? 9 : singleSelected.kind === "formula" ? 12 : 10;
    const max = singleSelected.kind === "table" || singleSelected.kind === "checklist" || singleSelected.kind === "quiz" ? 32 : singleSelected.kind === "flashcard" || singleSelected.kind === "cover" ? 48 : 96;
    const nextSize = Math.max(min, Math.min(max, (singleSelected.fontSize ?? fallback) + delta));
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, fontSize: nextSize } : item));
  };

  const setSelectedTextStyle = (patch: Partial<Pick<Item, "textAlign" | "fontWeight" | "fontStyle" | "textDecoration" | "textList" | "lineHeight">>) => {
    if (!singleSelected || selectionLocked || singleSelected.kind !== "text") return;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, ...patch } : item));
  };

  const setSelectedConnectorStyle = (style: ConnectorStyle) => {
    if (!singleSelected || singleSelected.kind !== "connector" || selectionLocked) return;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, connectorStyle: style } : item));
  };

  const setSelectedConnectorRouting = (routing: ConnectorRouting) => {
    if (!singleSelected || singleSelected.kind !== "connector" || selectionLocked) return;
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? { ...item, connectorRouting: routing } : item));
  };

  const detachSelectedConnector = () => {
    if (!singleSelected || singleSelected.kind !== "connector" || selectionLocked) return;
    if (!singleSelected.connectorStartBinding && !singleSelected.connectorEndBinding) {
      setNotice("Концы этой линии уже свободны");
      return;
    }
    commit(itemsRef.current.map((item) => item.id === singleSelected.id ? {
      ...item,
      connectorStartBinding: undefined,
      connectorEndBinding: undefined,
    } : item));
    setNotice("Связь отвязана от объектов");
  };

  // Measuring instruments are shared board objects, but rendered in a single
  // screen-space portal so their handles remain readable at any board zoom.
  type SubjectEntryOutcome={kind:"blocked";notice:string}|{kind:"opened";token:string;notice:string}|{kind:"created";itemId:string;notice:string};
  const chooseSubjectTool=(id:string,fromAssistant:boolean):SubjectEntryOutcome=>{
    const blocked=(notice:string):SubjectEntryOutcome=>({kind:"blocked",notice});
    const definition=mathematicalSubjectTools.find(entry=>entry.id===id);
    if(!definition||!canUseMathSubjects||!canEdit||!membershipCanSend()||!toolAllowedForRole(id==="math-formula"?"formula":"graph")||layoutEditing||presentation||saveBlocked||boardResumePendingRef.current)return blocked("Предметный инструмент недоступен для текущего предмета или прав.");
    const rect=board.current?.getBoundingClientRect();const liveView=viewRef.current;
    if(!rect||rect.width<=0||rect.height<=0)return blocked("Доска пока недоступна.");
    const visible=new Set(assistantContextItems(itemsRef.current,true).map(item=>item.id));
    const destination=resolveSubjectWorksheetDestination(definition.id,itemsRef.current,visible,agentSelectionRef.current);
    if(destination.kind==="blocked"||destination.kind==="existing"&&remoteEditorFor(destination.item.id))return blocked("Выберите одну доступную, видимую и незаблокированную предметную доску без другого редактора.");
    if(!fromAssistant)finishEdit();
    const centerX=(rect.width/2-liveView.x)/liveView.zoom,centerY=(rect.height/2-liveView.y)/liveView.zoom;
    if(!Number.isFinite(centerX)||!Number.isFinite(centerY))return blocked("Не удалось определить область доски.");
    if(id.startsWith("subject-task-")||id==="chem-assignments"||id==="chem-formulas"&&destination.kind==="existing"){
      const target=destination.kind==="existing"?destination.item:makeSubjectToolItem(definition.id,centerX,centerY,createId);
      if(destination.kind==="new"){
        if(id==="chem-assignments")provisionalChemistryWorksheets.current.add(target.id);else provisionalSubjectTaskBoards.current.add(target.id);
      }
      const mode=id==="chem-formulas"?"equation":"task";
      const entryId=openSubjectBoardEntry(target,mode);
      if(!entryId){provisionalChemistryWorksheets.current.delete(target.id);provisionalSubjectTaskBoards.current.delete(target.id);return blocked("Не удалось открыть новый черновик задания. Проверьте права, состояние и лимит 48 записей.");}
      setSubjectToolsOpen(false);
      return {kind:"opened",token:`${target.id}:${entryId}`,notice:"Открыт редактор. Создана локальная пустая запись черновика; заполнение и сохранение выполняются в редакторе. Пустая запись удаляется при штатном закрытии."};
    }
    let item=makeSubjectToolItem(definition.id,centerX,centerY,createId);
    if(id==="chem-experiments"){
      if(!commit([...itemsRef.current,item],{immediatePaint:true})||!itemsRef.current.some(value=>value.id===item.id&&value.kind===item.kind&&value.graphFigureId===item.graphFigureId))return blocked("Не удалось добавить химический стол.");
      setTool("select");setSelected([item.id]);setSubjectToolsOpen(false);fitToBounds(boardItemBounds([item]),70);
      const notice="Химический стол добавлен на доску локально. Опыты не запущены; серверное сохранение отдельно.";setNotice(notice);return {kind:"created",itemId:item.id,notice};
    }
    item=markDetachedEditor(item);
    if(item.graphFigureId?.startsWith("chem-formula-")){
      if(!commit([...itemsRef.current,item],{immediatePaint:true})||!itemsRef.current.some(value=>value.id===item.id&&value.graphFigureId===item.graphFigureId))return blocked("Не удалось создать локальный черновик химических уравнений.");
      provisionalChemistryBoards.current.add(item.id);setSelected([item.id]);
    }else setSelected([]);
    setTool("select");setSubjectToolsOpen(false);
    if(id==="chem-periodic-table")setPeriodicEditorItem(item);
    else if(id==="physics-circuits")setCircuitEditorItem(item);
    else if(isSchoolDiagramId(id))setSchoolEditorItem(item);
    else if(id.startsWith("physics-")||id.startsWith("chem-"))setScienceEditorItem(item);
    else{
      setPendingMathItem(item);
      if(item.kind==="fraction")openFractionEditor(item);else if(item.kind==="formula")openFormulaEditor(item);else openGraphEditor(item);
      setSelected([]); // a newly opened detached draft is not yet a board item
    }
    return {kind:"opened",token:item.id,notice:item.graphFigureId?.startsWith("chem-formula-")?"Открыт редактор уравнений, создана локальная пустая заготовка. Уравнение ещё не составлено и не подтверждено сервером.":"Открыт редактор. Новый объект ещё не добавлен: заполните и сохраните его в самом редакторе."};
  };
  const sharedInstruments = useMemo(() => items.filter(item => item.kind === "instrument").map(item=>{
    const live=boardLiveContent(item,remoteLiveItems[item.id]);
    const pose=remoteObjectPoses[item.id];
    return pose?{...live,x:pose.x,y:pose.y,rotation:pose.rotation}:live;
  }), [items,remoteLiveItems,remoteObjectPoses]);
  const previewSharedInstrument=(id:string,patch:Partial<Item>,finished=false)=>{
    const base=getCurrentItemIndex(itemsRef.current).get(id);
    if(!base||base.kind!=="instrument"||base.locked||!canEdit)return;
    workChannel.current?.publishTransform([toBoardObjectPose({...base,...patch},objectPoseOrigin(base))],finished);
  };
  const addSharedInstrument=(type:InstrumentType,point:Point,scale:number)=>{
    if(!canEdit||!membershipCanSend()||saveBlocked||boardResumePendingRef.current)return null;
    const dimensions:Record<InstrumentType,[number,number]>={
      ruler:[410,88],triangle:[340,260],protractor:[360,205]
    };
    const [width,height]=dimensions[type];
    const instrument:Item={
      id:createId(),kind:"instrument",x:point.x,y:point.y,width,height,
      text:"",instrumentType:type,instrumentScale:scale,rotation:0
    };
    if(!commit([...itemsRef.current,instrument],{immediatePaint:true}))return null;
    return itemsRef.current.find(item=>item.id===instrument.id&&item.kind==="instrument"&&item.instrumentType===type)??null;
  };
  const updateSharedInstrument=(id:string,patch:Partial<Item>)=>{
    const current=itemsRef.current;
    const item=current.find(candidate=>candidate.id===id&&candidate.kind==="instrument");
    // A peer can lock or remove an instrument while its pointer is captured.
    // Re-check the current authoritative item, not the rendered gesture prop.
    if(!canEdit||!item||item.locked)return;
    commit(current.map(candidate=>candidate.id===id?{...candidate,...patch}:candidate));
  };
  const removeSharedInstrument=(id:string)=>{
    const current=itemsRef.current;
    const item=current.find(candidate=>candidate.id===id&&candidate.kind==="instrument");
    if(!canEdit||!item||item.locked)return;
    commit(current.filter(candidate=>candidate.id!==id));
  };
  const visibleItems = useMemo(() => committedDisplayItems.filter((item) => !item.hidden && item.kind !== "instrument"), [committedDisplayItems]);
  // Both the local model and the committed read-side projection use the same
  // permanent render layers. No speculative peer stroke or expiration timer.
  const displayInkItems=visibleItems;
  const visibleObjects = visibleItems;
  const objectCount = items.length;
  const drawingCount = useMemo(() => items.filter(isInkItem).length, [items]);
  // Only actual objects need minimap markers; strokes are already rasterized.
  const minimapObjects = useMemo(() => collectMinimapObjects(visibleItems), [visibleItems]);
  const miniContentBounds = useMemo(() => visualBoundsOf(visibleItems), [visibleItems]);
  // Rasterize unselected, unlocked pen/marker runs in every role. Selected
  // ink remains a real DOM object for handles, moving and rotating. The
  // separate geometric hit test resolves clicks on canvas strokes.
  // Runs are separated by ordinary objects, preserving their z-order.
  // Selecting a text box, image or subject widget must not invalidate the
  // cached Canvas for thousands of unrelated strokes. Only the small set of
  // selected *ink* that moves into DOM editing handles affects layer grouping.
  const selectedInkKey=useMemo(() => selectedIds.size>24 ? "" :
    [...selectedIds].filter(id=>{
      const candidate=itemById.get(id);
      return candidate && isInkItem(candidate) && !!candidate.points?.length;
    }).sort().join("\u0000"),[selectedIds,itemById]);
  // A peer may drag a pencil stroke that is normally in the raster ink run.
  // Promote only its ID into the DOM while being transformed, without
  // rebuilding ink layers for every intermediate coordinate update.
  const remotePoseIdsKey=Object.keys(remoteObjectPoses).sort().join("\u0000");
  const remotePoseIds=useMemo(()=>
    new Set(remotePoseIdsKey?remotePoseIdsKey.split("\u0000"):[]),[remotePoseIdsKey]);
  const remoteInkKey=[...remotePoseIds].filter(id=>{
    const item=itemById.get(id);
    return !!item&&isInkItem(item)&&!!item.points?.length;
  }).join("\u0000");
  const detailedInkIds=useMemo(() =>
    new Set([...(selectedInkKey?selectedInkKey.split("\u0000"):[]),
      ...(remoteInkKey?remoteInkKey.split("\u0000"):[]),...(activeDrawingId?[activeDrawingId]:[])]),[selectedInkKey,remoteInkKey,activeDrawingId]);
  const inkLayers = useMemo(() => {
    type Layer =
      | { kind: "ink"; key: string; strokes: Item[]; bounds: Bounds }
      | { kind: "item"; key: string; item: Item };
    const layers: Layer[] = [];
    let run: Item[] = [];
    let runKey="ink-root";
    const flush = () => {
      if (!run.length) return;
      const bounds = inkRunBounds(run);
      if (bounds) layers.push({ kind: "ink", key: runKey, strokes: run, bounds });
      run = [];
    };
    // A few selected strokes may show their editing handles individually.
    // Large lasso selections remain batched to avoid thousands of DOM nodes.
    for (const item of displayInkItems) {
      if (isInkItem(item) && item.points?.length &&
          !detailedInkIds.has(item.id)) run.push(item);
      else { flush(); layers.push({ kind: "item", key: item.id, item }); runKey="ink-after:"+item.id; }
    }
    flush();
    return layers;
  }, [displayInkItems, detailedInkIds]);
  const renderEntries = useMemo(() => {
    // Wait for ResizeObserver before mounting a heavy board. Without viewport
    // dimensions the old renderer mounted every single object at startup.
    if (!boardViewportSize.width || !boardViewportSize.height) return [] as typeof inkLayers;
    // Prefetch part of the next screen for compositor-only swipes: otherwise
    // the user could see empty edges before the gesture's final React commit.
    const margin = Math.min(600,Math.max(280,boardViewportSize.width*.45)) / Math.max(0.1, view.zoom);
    const left = -view.x / view.zoom - margin, top = -view.y / view.zoom - margin;
    const right = (boardViewportSize.width - view.x) / view.zoom + margin;
    const bottom = (boardViewportSize.height - view.y) / view.zoom + margin;
    return inkLayers.filter(layer => {
      if (layer.kind === "item" && (selectedIds.has(layer.item.id) ||
          layer.item.id === editing || remotePoseIds.has(layer.item.id))) return true;
      if(layer.kind==="item"&&isInkItem(layer.item)){
        const bounds=inkRasterBounds(layer.item);
        return bounds.right>=left&&bounds.left<=right&&bounds.bottom>=top&&bounds.top<=bottom;
      }
      const bounds = layer.kind === "ink" ? layer.bounds :
        layer.item.kind==="sticky"&&layer.item.stickerInk?.length?cachedStickerVisualBounds(layer.item):layer.item;
      return bounds.x + bounds.width >= left && bounds.x <= right &&
        bounds.y + bounds.height >= top && bounds.y <= bottom;
    });
  }, [inkLayers, boardViewportSize.width, boardViewportSize.height, view.x, view.y, view.zoom, selectedIds, editing, remotePoseIds]);
  const rasterDpr=window.devicePixelRatio||1;
  const rasterBudgets=useMemo(()=>{
    const runs=renderEntries.filter(entry=>entry.kind==="ink");
    const caps=allocateInkLayerBudgets(runs.map(run=>run.bounds),boardViewportSize,view.zoom,rasterDpr);
    return new Map(runs.map((run,i)=>[run.key,caps[i]] as const));
  },[renderEntries,boardViewportSize.width,boardViewportSize.height,view.zoom,rasterDpr]);
  const miniViewport = minimapViewport(view, boardViewportSize);
  const miniBounds = minimapDragExtent.current ?? minimapExtent(miniContentBounds, miniViewport);
  function paintMinimap(next: View) {
    const map = minimapSvg.current, frame = minimapFrame.current;
    if (!map || !frame) return;
    const visible = minimapViewport(next, boardViewportSize);
    if (!visible) return;
    map.setAttribute("viewBox", minimapViewBox(minimapDragExtent.current ?? minimapExtent(miniContentBounds, visible)));
    for (const key of ["x", "y", "width", "height"] as const) frame.setAttribute(key, String(visible[key]));
  }
  function navigateMinimap(e: PE<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    const current = viewerPendingPan.current ?? viewRef.current;
    const visible = minimapViewport(current, boardViewportSize);
    if (!visible || !minimapDragExtent.current) return;
    const target = minimapTarget({ x: e.clientX - rect.left, y: e.clientY - rect.top }, rect, minimapDragExtent.current, visible);
    if (!target) return;
    scheduleViewerPan({ ...current, x: boardViewportSize.width / 2 - target.x * current.zoom,
      y: boardViewportSize.height / 2 - target.y * current.zoom });
  }
  function finishMinimap(cancel = false) {
    if (!minimapDragExtent.current) return;
    minimapDragExtent.current = null;
    finishViewerPan(cancel);
  }
  const layerRows = useMemo(() => {
    const seenGroups = new Set<string>();
    const rows: Item[] = [];
    let shownInk=0;
    for (let indexValue = items.length - 1; indexValue >= 0; indexValue--) {
      const item = items[indexValue];
      // Keep the layer panel cheap even when it contains 10,000 strokes.
      // The 80 most recent strokes can be accessed individually here;
      // all of them remain selectable with lasso or by clicking the canvas.
      if (isInkItem(item) && ++shownInk > 80) continue;
      if (item.groupId) {
        if (seenGroups.has(item.groupId)) continue;
        seenGroups.add(item.groupId);
      }
      rows.push(item);
    }
    return rows;
  }, [items]);

  const { linkedComments, presentationFrames } = useMemo(() => {
    const comments: Item[] = [];
    const frames: Array<{ item: Item; index: number }> = [];
    items.forEach((item, indexValue) => {
      if (item.kind === "comment") comments.push(item);
      if (item.kind === "frame" && !item.hidden) frames.push({ item, index: indexValue });
    });
    frames.sort((a, b) => (a.item.presentationOrder ?? a.index) - (b.item.presentationOrder ?? b.index));
    return {
      linkedComments: comments.filter((item) => !item.hidden && item.commentTargetId),
      presentationFrames: frames.map((entry) => entry.item),
    };
  }, [items]);
  const activePresentationFrame = presentationFrames.length
    ? presentationFrames[Math.min(presentationFrameIndex, presentationFrames.length - 1)]
    : null;
  const showPresentationFrame = (indexValue: number) => {
    const frames = itemsRef.current.filter((item) => item.kind === "frame" && !item.hidden).sort((a, b) => (a.presentationOrder ?? itemsRef.current.indexOf(a)) - (b.presentationOrder ?? itemsRef.current.indexOf(b)));
    if (!frames.length) {
      requestAnimationFrame(() => fitToBounds(visualBoundsOf(itemsRef.current.filter((item) => !item.hidden)), 70));
      return;
    }
    const normalized = ((indexValue % frames.length) + frames.length) % frames.length;
    setPresentationFrameIndex(normalized);
    requestAnimationFrame(() => fitToBounds({
      x: frames[normalized].x,
      y: frames[normalized].y,
      width: frames[normalized].width,
      height: frames[normalized].height,
    }, 64));
  };
  const startPresentation = () => {
    if((formulaEditorId)&&!closeFormulaEditor())return;
    if((frameNotesEditorId)){setNotice("Сначала завершите редактирование заметок к фрейму.");return;}
    finishEdit();
    const selectedFrameId = selected.length === 1 ? itemsRef.current.find((item) => item.id === selected[0] && item.kind === "frame")?.id : undefined;
    const frames = itemsRef.current.filter((item) => item.kind === "frame" && !item.hidden).sort((a, b) => (a.presentationOrder ?? itemsRef.current.indexOf(a)) - (b.presentationOrder ?? itemsRef.current.indexOf(b)));
    const startIndex = selectedFrameId ? Math.max(0, frames.findIndex((frame) => frame.id === selectedFrameId)) : 0;
    setSelected([]);
    setTool("select");
    setLayersOpen(false);
    setSearchOpen(false);
    setTemplatesOpen(false);
    setTableEditorId(null);
    setTableDraft(null);
    setChecklistEditorId(null);
    setChecklistDraft(null);
    setQuizEditorId(null);
    setQuizDraft(null);
    setFlashcardEditorId(null);
    setFlashcardDraft(null);
    setShortcutsOpen(false);
    if((!formulaEditorId))closeFormulaEditor();
    setFrameNotesEditorId(null);
    setFrameNotesDraft("");
    setPresentationNotesOpen(false);
    setPresentationSlidesOpen(false);
    setPresentationLaser(false);
    setPresentationLaserPos(null);
    setPresentationSpotlight(false);
    setPresentationSpotlightPos(null);
    setPresentationElapsed(0);
    setPresentationCountdownRemaining(presentationCountdownTotal);
    setPresentationTimerRunning(true);
    setPresentationBlackout(false);
    setPresentation(true);
    setPresentationFrameIndex(startIndex);
    showPresentationFrame(startIndex);
  };
  const publicPresentationAutoStarted = useRef(false);
  useEffect(() => {
    if (!publicPresentation || publicPresentationAutoStarted.current) return;
    publicPresentationAutoStarted.current = true;
    setPresentation(true);
    setPresentationTimerRunning(false);
    setPresentationFrameIndex(0);
    setPresentationSlidesOpen(false);
    window.setTimeout(() => showPresentationFrame(0), 80);
  }, [publicPresentation, boardSummary.id]);

  const stepPresentation = (direction: number) => {
    if (!presentationFrames.length) return;
    showPresentationFrame(presentationFrameIndex + direction);
  };
  const formatPresentationTime = (seconds: number) => `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
  const toggleFullscreen = async () => {
    try {
      // The rotated same-origin browser board owns a logical landscape
      // viewport. Fullscreen the outer document, not the inner iframe.
      const framed=window.parent!==window&&new URLSearchParams(location.search).get("lektrus-board-frame")==="1";
      const target=framed?window.parent.document:document;
      if (target.fullscreenElement) await target.exitFullscreen();
      else {
        await target.documentElement.requestFullscreen();
        if(framed)try{await (window.parent.screen.orientation as ScreenOrientation&{lock?:(value:"landscape")=>Promise<void>})?.lock?.("landscape")}catch{/* Logical frame still works. */}
      }
    } catch { setNotice("Браузер не разрешил полноэкранный режим"); }
  };

  const presentationQuizzes = (activePresentationFrame
    ? containedByFrame(activePresentationFrame, items).filter((item) => item.kind === "quiz")
    : items.filter((item) => item.kind === "quiz" && !item.hidden)) as Item[];
  const presentationQuizzesRevealed = presentationQuizzes.length > 0 && presentationQuizzes.every((item) => item.quizRevealed);
  const togglePresentationQuizAnswers = () => {
    if (!presentationQuizzes.length) { setNotice("На текущем слайде нет мини-тестов"); return; }
    const ids = new Set(presentationQuizzes.map((item) => item.id));
    const reveal = !presentationQuizzesRevealed;
    commit(itemsRef.current.map((item) => ids.has(item.id) ? { ...item, quizRevealed: reveal } : item));
    setNotice(reveal ? "Правильные ответы показаны" : "Правильные ответы скрыты");
  };
  const resetPresentationQuizzes = () => {
    if (!presentationQuizzes.length) { setNotice("На текущем слайде нет мини-тестов"); return; }
    const ids = new Set(presentationQuizzes.map((item) => item.id));
    commit(itemsRef.current.map((item) => ids.has(item.id) ? { ...item, quizSelected: undefined, quizRevealed: false } : item));
    setNotice("Ответы на текущем слайде сброшены");
  };

  const presentationFlashcards = (activePresentationFrame
    ? containedByFrame(activePresentationFrame, items).filter((item) => item.kind === "flashcard")
    : items.filter((item) => item.kind === "flashcard" && !item.hidden)) as Item[];
  const presentationFlashcardsFlipped = presentationFlashcards.length > 0 && presentationFlashcards.every((item) => item.flashcardFlipped);
  const togglePresentationFlashcards = () => {
    if (!presentationFlashcards.length) { setNotice("На текущем слайде нет карточек"); return; }
    const ids = new Set(presentationFlashcards.map((item) => item.id));
    const flipped = !presentationFlashcardsFlipped;
    commit(itemsRef.current.map((item) => ids.has(item.id) ? { ...item, flashcardFlipped: flipped } : item));
    setNotice(flipped ? "Показаны ответы всех карточек" : "Показаны вопросы всех карточек");
  };

  const presentationChecklists = (activePresentationFrame
    ? containedByFrame(activePresentationFrame, items).filter((item) => item.kind === "checklist")
    : items.filter((item) => item.kind === "checklist" && !item.hidden)) as Item[];
  const presentationCovers = (activePresentationFrame
    ? containedByFrame(activePresentationFrame, items).filter((item) => item.kind === "cover")
    : items.filter((item) => item.kind === "cover" && !item.hidden)) as Item[];
  const resetPresentationInteractions = () => {
    const quizIds = new Set(presentationQuizzes.map((item) => item.id));
    const cardIds = new Set(presentationFlashcards.map((item) => item.id));
    const checklistIds = new Set(presentationChecklists.map((item) => item.id));
    const coverIds = new Set(presentationCovers.map((item) => item.id));
    if (quizIds.size && !cardIds.size && !checklistIds.size && !coverIds.size) { resetPresentationQuizzes(); return; }
    if (!quizIds.size && !cardIds.size && !checklistIds.size && !coverIds.size) { setNotice("На текущем слайде нет интерактивных заданий"); return; }
    commit(itemsRef.current.map((item) => {
      if (quizIds.has(item.id)) return { ...item, quizSelected: undefined, quizRevealed: false };
      if (cardIds.has(item.id)) return { ...item, flashcardFlipped: false };
      if (checklistIds.has(item.id)) return { ...item, checklistDone: (item.checklistItems ?? []).map(() => false) };
      if (coverIds.has(item.id)) return { ...item, coverOpen: false };
      return item;
    }));
    setNotice("Интерактивные задания текущего слайда сброшены");
  };

  // Peer ink can arrive every 24ms. Keep the acknowledged model current
  // immediately, but coalesce synchronous localStorage work outside paint.
  const scheduleRemoteBackup=(data:DocumentData)=>{
    if(membershipWrite.current.reconciling)return;
    const backupEpoch=membershipWrite.current.epoch;
    pendingRemoteBackup.current=data;
    if(remoteBackupTimer.current!==null)return;
    remoteBackupTimer.current=setTimeout(()=>{
      remoteBackupTimer.current=null;
      const latest=pendingRemoteBackup.current;
      pendingRemoteBackup.current=null;
      if(membershipWrite.current.reconciling||membershipWrite.current.epoch!==backupEpoch||!latest||!boardMounted.current||remoteSaveInFlight.current||pendingRemote.current||
        gesture.current||eraserSession.current||!snapshot.current||
        documentFingerprint(snapshot.current)!==documentFingerprint(latest))return;
      try{
        const serialized=measureBoardWork("draft_serialize",()=>selfhostMode?localDraftSerializer.document(latest):JSON.stringify(latest));
        if(serialized!==lastLocalSerialized.current){
          writeLocalWorkingCopy(serialized,true);lastLocalSerialized.current=serialized;
        }
      }catch{/* server remains authoritative */}
    },500);
  };
  const applyServerDocument = (row: RemoteBoardDocument, data: DocumentData, remoteFingerprint: string,forceFull=false) => {
    // The receiver already validated and hashed this revision. Recompute only
    // if resolving bound connectors actually changes the incoming geometry.
    // Normalize connector positions before setting the clean baseline.
    const incomingItemsBeforeSync = data.items;
    data.items = syncBoundConnectors(incomingItemsBeforeSync);
    // Background-only revisions must not reset the active pen, zoom, current
    // selection or object editor on a student device. They are shared document
    // data, but not drawing gestures.
    const localDoc=currentDocument();
    const incomingFingerprint=data.items===incomingItemsBeforeSync?remoteFingerprint:documentFingerprint(data);
    const onlyBackgroundChanged=
      JSON.stringify(localDoc.background)!==JSON.stringify(data.background) &&
      sharedBoardFingerprint({...localDoc,background:data.background})===incomingFingerprint;
    remoteVersion.current = row.version;
    acknowledgedDocument.current = incomingFingerprint;
    acknowledgedSharedContent.current = incomingFingerprint;
    acknowledgedBoardData.current = data;
    confirmAttachmentDecisions(data);
    pendingRemote.current = null;
    if(forceFull)setTableRecoveryBlocked(false);
    if(forceFull)setStudyRecoveryBlocked(false);
    queuedRemoteSnapshot.current = null;
    remoteSaveFailures.current = 0;
    remoteDeniedRetryVersion.current=null;
    if (remoteRetryTimer.current) { clearTimeout(remoteRetryTimer.current); remoteRetryTimer.current = null; }
    setRemoteConflict(null);
    if(onlyBackgroundChanged&&!forceFull){
      setBoardBackground(normalizeBoardBackground(data.background));
      setLectrisBoardOrganization(current=>({...current,subject:typeof data.subject==="string"?normalizeLektrusSubject(data.subject):""}));
      snapshot.current=data;
      cleanRemoteSnapshot.current=data;scheduleRemoteBackup(data);
      setSaveStatus("Общий фон обновлён");
      return;
    }
    setTableEditorId(null); setChecklistEditorId(null); setQuizEditorId(null);
    setFlashcardEditorId(null); setFormulaEditorId(null); setFrameNotesEditorId(null);
    // Receive server changes without closing an editor, dropping the selected
    // object or cancelling the current tool/undo history.
    const incomingItems=expandDocumentInk(data);
    // Install durable geometry in the same React update as live retirement.
    display(incomingItems,true);
    history.current=[eraserSession.current?.before??incomingItems];
    index.current=0;
    snapshot.current=data;
    setTitle(data.title);
    setBoardBackground(normalizeBoardBackground(data.background));
    setBackgroundIsShared(data.backgroundShared!==false);
    setLectrisBoardOrganization(current=>({...current,
      subject:typeof data.subject==="string"?normalizeLektrusSubject(data.subject):""}));
    setSelected(current=>current.filter(id=>incomingItems.some(item=>item.id===id)));
    cleanRemoteSnapshot.current=data;scheduleRemoteBackup(data);
    setSaveStatus("Получена серверная версия");
  };
  receiveRemote.current = row => {
    return measureBoardWork("revision_receive",()=>{
    if (!boardMounted.current || row.board_id !== boardSummary.id) return;
    if(membershipWrite.current.reconciling){
      if(!deferredRemote.current||row.version>deferredRemote.current.version)deferredRemote.current=row;
      return;
    }
    const tracePreviousVersion=remoteVersion.current??-1;
    if(selfhostMode&&row.version>tracePreviousVersion)selfhostJournalRevisionReceived(boardSummary.id,row);
    for(const cursor of row.ink_cursors??[]){
      if(cursor.user_id===authUser.id)continue;
      const previous=pendingCommittedCursors.current.get(cursor.user_id);
      if(!previous||previous.version<=row.version)
        pendingCommittedCursors.current.set(cursor.user_id,{version:row.version,cursor});
    }
    const publishCommittedCursors=(visibleVersion=remoteVersion.current??-1)=>{
      for(const [id,entry] of pendingCommittedCursors.current){
        if(entry.version>visibleVersion)continue;
        const cursor=entry.cursor;
        remoteCursorStore.push({userId:id,name:cursor.name,role:cursor.role,x:cursor.x,y:cursor.y,updatedAt:cursor.sent_at},true);
        pendingCommittedCursors.current.delete(id);
      }
    };
    // Stale/own echoes cannot occupy the deferred slot during a gesture.
    const saving=remoteSaveInFlight.current;
    // A foreign exact successor no longer proves a pending ink CAS failed:
    // negotiated independent strokes can still commit after that revision.
    // Wait for the bounded writer's ACK before changing its merge baseline.
    const maySupersede=selfhostMode&&saving&&!remoteSaveInkMayRebase.current&&!!acknowledgedBoardData.current&&
      isForeignSuccessor(remoteVersion.current,row.version,row.updated_by,authUser.id);
    const preliminary = remoteUpdateDecision(remoteVersion.current, row.version, saving&&!maySupersede, false);
    journalSettleRevision();
    if (preliminary === "ignore"){
      setCommittedProjection(current=>current&&current.version<=(remoteVersion.current??-1)?null:current);
      publishCommittedCursors();return;
    }
    // Real ink may reconcile while drawing or erasing; other gesture geometry
    // still depends on its initial snapshot and must wait until release.
    const gestureDefers=gesture.current&&["drag","resize","rotate","connector","connector-end","hand-smart","erase"].includes(gesture.current.mode);
    if (preliminary === "defer"||gestureDefers) {
      if(selfhostMode){
        const waiting=journalDeferred.current;
        if(waiting)waiting.latest=Math.max(waiting.latest,row.version);
        else{
          const reason=preliminary==="defer"?"save_in_flight":"gesture";
          journalDeferred.current={first:row.version,latest:row.version,started:performance.now(),reason};
          selfhostJournalRevisionWaitStarted(boardSummary.id,row.version,reason);
        }
      }
      if (!deferredRemote.current || row.version > deferredRemote.current.version) {
        try{
          const data=parseRealtimeDocument(row.document,validatedRemoteItems.current);
          rememberCommittedAssets(data);
          const base=acknowledgedBoardData.current;
          const projection=prepareCommittedBoardProjection(row.version,base?expandDocumentInk(base):[],expandDocumentInk(data),committedProjectionEquality);
          deferredRemote.current=row;
          setCommittedProjection(current=>!current||projection.version>=current.version?projection:current);
          // A confirmed cursor must not wait for our unrelated writer either.
          publishCommittedCursors(row.version);
        }catch{
          if(selfhostMode)selfhostLogBoardSync(boardSummary.id,{event:"revision_rejected",version:row.version});
          return false;
        }
      }
      return;
    }
    const busy = !!(editing || tableEditorId || checklistEditorId || quizEditorId || flashcardEditorId || formulaEditorId || frameNotesEditorId);
    const dirty = canEdit && (busy ||
      documentFingerprint(currentDocument()) !== acknowledgedSharedContent.current);
    const decision = dirty || !!pendingRemote.current ? "conflict" : "apply";
    try {
      const data=parseRealtimeDocument(row.document,validatedRemoteItems.current);
      rememberCommittedAssets(data);
      const drawing=gesture.current;
      if(drawing?.mode==="draw"&&drawing.ink&&!drawing.inkInterrupted&&peerRemovedDurableInk(
        acknowledgedBoardData.current?expandDocumentInk(acknowledgedBoardData.current):[],expandDocumentInk(data),
        {id:drawing.ink.id,stickerId:drawing.sticker?.id})){
        // A peer erased the already-visible real stroke. Never write that ID
        // again, including delayed pointer samples and the final pointer-up.
        drawing.inkInterrupted=true;lastInkGesture.current=null;cancelInkCheckpoint();setActiveDrawingId(null);
      }
      if (isOwnRemoteRevision(row, authUser.id, lastAttempt.current, documentFingerprint)) {
        remoteVersion.current = row.version;
        acknowledgedDocument.current = lastAttempt.current!.fingerprint;
        acknowledgedSharedContent.current = documentFingerprint(data);
        acknowledgedBoardData.current = data;
        confirmAttachmentDecisions(data);
        return;
      }
      // Rebase the pre-erase undo snapshot as well as the visible model.
      // A competing edit must not block live eraser checkpoints until release.
      const erasing=eraserSession.current;
      if(erasing)erasing.before=mergeBoardItems(
        acknowledgedBoardData.current?expandDocumentInk(acknowledgedBoardData.current):[],
        erasing.before,expandDocumentInk(data));
      // A different viewport is not new shared board content. Accept the
      // version without resetting selected objects, active tool or ink layers.
      // Compute the validated remote fingerprint once for the clean/merge paths.
      const remoteFingerprint=documentFingerprint(data);
      if (decision === "apply" &&
          remoteFingerprint === acknowledgedSharedContent.current) {
        remoteVersion.current = row.version;
        acknowledgedDocument.current = remoteFingerprint;
        acknowledgedBoardData.current=data;
        confirmAttachmentDecisions(data);
        return;
      }
      if (decision === "conflict") {
        // Collaborative boards should converge automatically instead of asking the user
        // to choose between "my" and "server" versions.
        // The local model uses immutable item snapshots. Validate the same
        // fields as before without serializing every unchanged item again
        // during each incoming ink checkpoint.
        const local = parseRealtimeDocument(currentDocument(),validatedLocalItems.current);
        const remote = data;
        // Rebase every unsaved local change on the last ACKNOWLEDGED version,
        // not just the special editors. This preserves fresh ink, eraser
        // deletions and moves while accepting independent remote changes.
        const previousAcknowledgedItems=acknowledgedBoardData.current?expandDocumentInk(acknowledgedBoardData.current):[];
        // If a peer locked the object while we were typing, discard only the
        // unsaved text rather than send a new write to that locked object.
        if(editing){
          const locked=expandDocumentInk(remote).find(item=>item.id===editing&&item.locked);
          if(locked)local.items=local.items.map(item=>item.id===editing?{...item,text:locked.text}:item);
        }
        if(legacyTableIdentity){
          const conflicts=collectTableGridConflicts(acknowledgedBoardData.current?.items??[],local.items,remote.items);
          if(conflicts.length){
            const saved=rememberTableConflicts(conflicts);
            setTableRecoveryBlocked(!saved);
            if(!saved){
              // Rebase would discard the sole conflicting table draft. Keep
              // old CAS baseline AND local working copy until it is archived.
              pendingRemote.current=row;
              if(maySupersede)remoteSaveSuperseded.current=true;
              setSaveStatus("Локальный черновик таблицы защищён; синхронизация приостановлена");
              return false;
            }
            setNotice("Конфликт таблицы: ваш черновик сохранён отдельно, доступно скачивание.");
          }else if(pendingRemote.current)setTableRecoveryBlocked(false);
        }
        {
          const study=collectStudyEditorConflicts(acknowledgedBoardData.current?.items??[],local.items,remote.items);
          if(study.conflicts.length){
            const scalar=study.conflicts.some(d=>d.kind==="formula"||d.kind==="frame"||d.kind==="chart");
            const saved=rememberStudyConflicts(study.conflicts);
            setStudyRecoveryBlocked(!saved);
            if(!saved){
              // Never replace an unarchived definition or advance its CAS.
              pendingRemote.current=row;
              if(maySupersede)remoteSaveSuperseded.current=true;
              setSaveStatus(scalar?"Локальный черновик редактора защищён; синхронизация приостановлена":"Локальный черновик задания защищён; синхронизация приостановлена");
              return false;
            }
            setNotice(scalar?"Формула или фрейм недоступны: локальный текст сохранён отдельно.":"Конфликт учебного задания: черновик сохранён отдельно.");
          }else if(pendingRemote.current)setStudyRecoveryBlocked(false);
          if(study.staleResponses)setNotice("Задание изменилось. Ответы к старой версии не перенесены.");
        }
        const merged=mergeBoardDocumentEdits(acknowledgedBoardData.current,local,remote,localInkDeletes.current,isStudent&&!isBoardOwner,authUser.id);
        const mergedItems=expandDocumentInk(merged);
        for(const item of expandDocumentInk(remote))
          if(pendingEditorBases.current.has(item.id))pendingEditorBases.current.set(item.id,item);

        // A denied candidate may have been replaced by this authoritative
        // rebase (e.g. the teacher removed the previously locked assignment).
        // Do not leave an unrelated legal edit behind the obsolete 30s gate.
        // Network retry admission and duplicate/same-content revisions are unchanged.
        if(remoteRetryTimer.current!==null&&canReleaseDeniedSaveRetry(
          remoteDeniedRetryVersion.current,row.version,acknowledgedSharedContent.current,remoteFingerprint)){
          clearTimeout(remoteRetryTimer.current);
          remoteRetryTimer.current=null;
          remoteDeniedRetryVersion.current=null;
          remoteSaveFailures.current=0;
        }
        remoteVersion.current = row.version;
        acknowledgedDocument.current = remoteFingerprint;
        acknowledgedSharedContent.current = remoteFingerprint;
        acknowledgedBoardData.current = remote;
        confirmAttachmentDecisions(remote);
        pendingRemote.current = null;
        setRemoteConflict(null);
        setConflictLocalBackup(null);
        try { localStorage.removeItem(storageKey + ".conflict-backup"); } catch {}
        // Do not call applyDocument(): it resets pointer state, selection,
        // editor windows and the undo stack on EVERY server version.
        display(mergedItems,true);
        const mergedIds=new Set(mergedItems.map(item=>item.id));
        setSelected(current=>current.filter(id=>mergedIds.has(id)));
        if(editing){
          const edited=mergedItems.find(item=>item.id===editing);
          const remoteEdited=expandDocumentInk(remote).find(item=>item.id===editing);
          const previousText=previousAcknowledgedItems.find(item=>item.id===editing)?.text;
          if(!edited||remoteEdited?.locked||(!remoteEdited&&previousText!==undefined)){
            textEditSession.current=null;setEditing(null);
          }else{
            const session=textEditSession.current;
            if(session?.id===editing&&remoteEdited)textEditSession.current=rebaseTextEdit(session,previousText,remoteEdited.text,edited.text);
            draftRef.current=edited.text;setDraft(edited.text);
          }
        }
        history.current=[eraserSession.current?.before??mergedItems];
        index.current=0;
        snapshot.current=merged;
        setTitle(merged.title);
        setBoardBackground(normalizeBoardBackground(merged.background));
        setBackgroundIsShared(merged.backgroundShared!==false);
        setLectrisBoardOrganization(current=>({...current,
          subject:typeof merged.subject==="string"?normalizeLektrusSubject(merged.subject):""}));
        // If a still-running obsolete CAS is superseded, ensure its finally
        // sends the merged snapshot even if the scheduled flush has not run.
        queuedRemoteSnapshot.current=maySupersede?merged:null;
        setSaveStatus(documentFingerprint(merged)===remoteFingerprint?"Синхронизировано":"Синхронизация локальных изменений…");
        // The newest merged document is the ONLY valid save candidate.
        window.setTimeout(()=>{if(boardMounted.current)flushSave()},0);
        return;
      }
      applyServerDocument(row, data, remoteFingerprint);
    } catch {
      if(selfhostMode)selfhostLogBoardSync(boardSummary.id,{event:"revision_rejected",version:row.version});
      setNotice("Не удалось прочитать новую серверную версию. Повторяем синхронизацию.");
      return false;
    }
    finally{
      if(maySupersede&&(remoteVersion.current??-1)>=row.version){
        remoteSaveSuperseded.current=true;
        // Never allow a later ACK from the losing CAS to replace the rebase.
        if(deferredRemote.current&&deferredRemote.current.version<=row.version)deferredRemote.current=null;
      }
      if(selfhostMode&&row.version>tracePreviousVersion&&(remoteVersion.current??-1)>=row.version&&row.updated_by!==authUser.id)
        selfhostJournalRevisionApplied(boardSummary.id,row);
      if((remoteVersion.current??-1)>=row.version){
        setCommittedProjection(current=>current&&current.version<=(remoteVersion.current??-1)?null:current);
        // Keep only unconfirmed deletion intents. During a live erase the
        // next partial fragment may already be in the local draft.
        if(!eraserSession.current&&localInkDeletes.current.size&&acknowledgedBoardData.current){
          const remaining=new Set(expandDocumentInk(acknowledgedBoardData.current).map(item=>item.id));
          for(const id of localInkDeletes.current)if(!remaining.has(id))localInkDeletes.current.delete(id);
        }
      }
      // A geometry gesture may have retained a queued write when the
      // previous save completed. Once its postponed revision is accepted,
      // make the quiet exit paths (including unchanged/own ACKs) drain it.
      if((remoteVersion.current??-1)>=row.version&&!remoteSaveInFlight.current&&
         !deferredRemote.current&&queuedRemoteSnapshot.current){
        queuedRemoteSnapshot.current=null;
        if(saveTimer.current===null)saveTimer.current=setTimeout(()=>{if(boardMounted.current)flushSave()},0);
      }
      publishCommittedCursors();journalSettleRevision();
    }
    });
  };
  useEffect(()=>{
    if(!membershipRecovering||!selfhostMode||demoMode||layoutEditing||rollbackEditor)return;
    const epoch=membershipRenderEpoch,fence=membershipWrite.current,controller=new AbortController();
    let cancelled=false,retry:ReturnType<typeof setTimeout>|undefined;
    const current=()=>!cancelled&&!controller.signal.aborted&&boardMounted.current&&membershipWrite.current.epoch===epoch;
    const recover=async()=>{
      try{
        // A crash/reload may have left a persistent hold before the earlier
        // mounted editor had a chance to seal its working copy.
        if(!fence.token){
          const held=await readPermissionDraftHold(storageKey);if(!current())return;
          fence.token=held??createId();fence.hold=held?Promise.resolve(true):markPermissionDraftHold(storageKey,fence.token);
        }
        const token=fence.token;
        if(!await fence.hold){if(current())fence.hold=markPermissionDraftHold(storageKey,token);throw Error("permission_hold_unavailable");}
        if(!current())return;
        if(!await archivePermissionDraft(storageKey,token,fence.raw)){
          const held=await readPermissionDraftHold(storageKey);
          if(current()&&held!==token){fence.token=null;fence.hold=null;}
          throw Error("permission_archive_unavailable");
        }
        if(!current())return;
        fence.archived=true;
        // Already-sent ACKs remain authoritative even if a later request was
        // denied. A plain remoteSavePromise misses direct checkpoint pushes.
        while(remoteSaveInFlight.current&&current())await new Promise<void>(resolve=>setTimeout(resolve,80));
        if(!current())return;
        const row=await selfhostReadDocument(boardSummary.id,controller.signal,false,true);
        if(!current())return;
        if(!row.board||row.board.plan_read_only)throw Error("permission_role_changed");
        if(row.board.role!==fence.role||participantRoleFor(row.board.role,row.board.participant_role)!==fence.participant){
          // This full, authenticated read may overtake the roster event.
          membershipTransition.current([{userId:authUser.id,name:authUser.name,role:row.board.role,
            participantRole:participantRoleFor(row.board.role,row.board.participant_role),onlineAt:""}]);
          return;
        }
        if(row.version<(remoteVersion.current??-1)||deferredRemote.current&&deferredRemote.current.version>row.version)throw Error("permission_revision_advanced");
        const data=row.document?parseRealtimeDocument(row.document,validatedRemoteItems.current):parseDocument(JSON.stringify({version:1,title:row.board.title,subject:row.initial_subject??"",view:viewRef.current,items:[]}));
        rememberCommittedAssets(data);
        const clean=localDraftSerializer.document(data);
        if(!await sealPermissionDraft(storageKey,token,fence.raw,clean,current))throw Error("permission_archive_unsealed");
        if(!current())return;
        const later=deferredRemote.current&&deferredRemote.current.version>row.version?deferredRemote.current:null;
        deferredRemote.current=null;
        // History generated in an earlier authorization window is not a
        // safe undo source for the new window. No accepted board objects are
        // deleted: install the entire authoritative prefix/snapshot verbatim.
        textEditSession.current=null;setEditing(null);personalHistory.current={entries:[],cursor:0};
        pendingEditorBases.current.clear();localInkDeletes.current.clear();coveredEraseRoots.current.clear();
        lastAttempt.current=null;lastInkCursor.current=null;pendingCommittedCursors.current.clear();
        setCommittedProjection(null);
        applyServerDocument({board_id:row.board_id,version:row.version,document:row.document,updated_at:row.updated_at??"",updated_by:row.updated_by},data,documentFingerprint(data),true);
        lastLocalSerialized.current=clean;localBackupValid.current=true;membershipArchiveSealed.current=true;
        const hasPermissionDraft=fence.raw!==null;
        selfhostLogBoardSync(boardSummary.id,{event:"permission_restored",role:fence.participant,version:row.version,
          dirty:hasPermissionDraft,local_backup_valid:true,history_reset:true});
        membershipNoticeRetry.current=null;
        fence.raw=null;fence.token=null;fence.hold=null;fence.archived=true;fence.reconciling=false;fence.blocked=fence.role==="viewer"&&!adminMaintenance;
        setMembershipVolatileDraft(null);setMembershipRecovering(false);
        setNotice(permissionReadyNotice(fence.participant,hasPermissionDraft),hasPermissionDraft?10000:6000);
        if(later)receiveRemote.current(later);
      }catch(error){
        if(!current())return;
        const status=error instanceof SelfhostHttpError?error.status:0;
        const reason=permissionRecoveryReason(error instanceof Error?error.message:"",status);
        const message=permissionPendingNotice(fence.raw!==null&&!fence.archived,reason==="access_unavailable");
        const previous=membershipNoticeRetry.current,now=Date.now();
        // Repeated permission checks must not restart the toast every 1.6s
        // or fill the technical journal while the reader is still waiting.
        if(!previous||previous.epoch!==epoch||previous.reason!==reason||now-previous.at>=10000){
          selfhostLogBoardSync(boardSummary.id,{event:"permission_recovery_failed",role:fence.participant,
            version:remoteVersion.current??0,status,permission_reason:reason,dirty:fence.raw!==null,local_backup_valid:fence.archived});
          membershipNoticeRetry.current={epoch,reason,message,at:now};
        }
        if(!previous||previous.epoch!==epoch||previous.message!==message){
          if(fence.raw!==null&&!fence.archived)setNotice("");else setNotice(message,10000);
        }
        setSaveStatus("Проверяем права доступа…");
        // Storage errors leave the original copy/hold intact; retry instead
        // of dropping the sole local draft or reopening an unsafe writer.
        retry=setTimeout(()=>void recover(),1600);
      }
    };
    void recover();return()=>{cancelled=true;controller.abort();clearTimeout(retry)};
  },[membershipRecovering,membershipAttempt,membershipRenderEpoch,selfhostMode,demoMode,layoutEditing,rollbackEditor,adminMaintenance,boardSummary.id,storageKey]);
  useEffect(()=>{
    if(!boardRealtimeAwake||!boardResumePending||demoMode||layoutEditing)return;
    let cancelled=false;
    let retry:ReturnType<typeof setTimeout>|undefined;
    const controller=new AbortController();
    boardResumeRequestRunning.current=true;
    const refresh=async()=>{
      try{
        // Force an authenticated revision check even when the realtime socket
        // reconnects before a change notification reaches this device.
        // A short authenticated version probe avoids re-downloading unchanged
        // boards after ten minutes; a changed board still needs full rebase.
        let unchanged=false;
        if(selfhostMode&&!rollbackEditor&&acknowledgedBoardData.current&&remoteVersion.current!==null){
          try{
            const head=await selfhostReadDocumentVersion(boardSummary.id,controller.signal);
            if(Number.isSafeInteger(head.version)&&head.version===remoteVersion.current)
              unchanged=true;
          }catch{
            if(cancelled||controller.signal.aborted)return;
            // If the probe is unavailable, fall back to a safe full read.
          }
        }
        if(!unchanged){
          const row=rollbackEditor?await rollbackEditor.read(controller.signal):selfhostMode
            ? await selfhostReadDocument(boardSummary.id,controller.signal)
            : await getRemoteBoardDocument(boardSummary.id);
          if(cancelled)return;
          if(!row||row.board_id!==boardSummary.id||!Number.isSafeInteger(row.version)||
             row.version<0||(!row.document&&row.version>0))
            throw new Error("Серверный документ недоступен");
          if(row.document&&receiveRemote.current({
            board_id:row.board_id,version:row.version,document:row.document,
            updated_at:row.updated_at??"",updated_by:row.updated_by
          })===false)throw new Error("Серверная версия не применена");
          // A deferred revision is not yet reconciled. Do not unlock input
          // or flush queued local edits against a stale acknowledged version.
          if(row.version>(remoteVersion.current??-1)&&!(row.version===0&&!row.document))
            throw new Error("Ожидаем применения серверной версии");
        }
        boardResumePendingRef.current=false;
        setBoardResumePending(false);
        // A local unsent change was deliberately kept off the wire in sleep.
        // Resume saving only after the current server version is reconciled.
        flushSave();
      }catch(error){
        if(!cancelled){
          if(selfhostMode&&!rollbackEditor&&error instanceof SelfhostHttpError&&error.status===404)notifyBoardUnavailable();
          else setNotice("Восстанавливаем подключение к доске…");
          retry=setTimeout(()=>setBoardResumeAttempt(value=>value+1),Math.min(2000,300*2**Math.min(boardResumeAttempt,3)));
        }
      }finally{
        if(!cancelled)boardResumeRequestRunning.current=false;
      }
    };
    void refresh();
    return()=>{cancelled=true;controller.abort();clearTimeout(retry);boardResumeRequestRunning.current=false};
  },[boardRealtimeAwake,boardResumePending,boardResumeAttempt,selfhostMode,boardSummary.id,demoMode,layoutEditing,flushSave,rollbackEditor]);
  // Sample the local model and acknowledged content only off active gestures.
  // No polling, additional document reads, or raw lesson content.
  const journalSnapshot=useRef<()=>void>(()=>{});
  // Reuse canonicalized immutable items across quiet checkpoints. Never
  // canonicalize inside a pointer frame or change the write/merge baseline.
  const journalCanonicalItems=useRef<RealtimeItemCache>(new WeakMap());
  // Do not add a cold canonicalization pass to the startup/first-paint budget.
  const journalCanonicalEligibleAt=useRef(performance.now()+30_000);
  const journalCanonicalLast=useRef<{ack:string;local:string;fields:ReturnType<typeof canonicalCheckpointFingerprints>}|null>(null);
  journalSnapshot.current=()=>{
    const version=remoteVersion.current;
    if(!snapshot.current||version===null||gesture.current||eraserSession.current||labSimulationOnly.current)return;
    const data=currentDocument();
    const local=documentFingerprint(data),ack=acknowledgedSharedContent.current;
    const pending=remoteSaveInFlight.current||!!queuedRemoteSnapshot.current||!!saveTimer.current||!!pendingRemote.current||!!deferredRemote.current||
      remoteRetryTimer.current!==null||boardResumePendingRef.current||boardIdleSleeping.current;
    let canonical:Partial<ReturnType<typeof canonicalCheckpointFingerprints>>&{canonical_failed?:boolean;canonical_ms?:number}={};
    const baseline=acknowledgedBoardData.current;
    if(!pending&&!document.hidden&&performance.now()>=journalCanonicalEligibleAt.current&&baseline&&ack){
      const previous=journalCanonicalLast.current;
      if(previous?.ack===ack&&previous.local===local)canonical=previous.fields;
      else{
        const started=performance.now();
        try{
          const fields=canonicalCheckpointFingerprints(data,baseline,
            doc=>parseRealtimeDocument(doc,journalCanonicalItems.current),documentFingerprint);
          journalCanonicalLast.current={ack,local,fields};
          canonical=fields;
        }catch{canonical={canonical_failed:true};}
        canonical={...canonical,canonical_ms:Math.max(0,Math.round(performance.now()-started))};
        // A full canonical check took 97-121ms in the lesson journal.
        // Keep ordinary fingerprints every sample but do not repeat this
        // independent deep verification every 15 seconds of a busy lesson.
        journalCanonicalEligibleAt.current=performance.now()+60_000;
      }
    }
    let rasterPixels=0,rasterLayers=0;
    for(const canvas of board.current?.querySelectorAll<HTMLCanvasElement>("canvas.viewer-ink-canvas")??[]){
      if(canvas.width>0&&canvas.height>0){rasterPixels+=canvas.width*canvas.height;rasterLayers++;}
    }
    selfhostLogBoardSync(boardSummary.id,{event:"state_checkpoint",version,
      fingerprint:ack??undefined,local_fingerprint:local,count:data.items.length+(data.ink?.length??0),
      raster_pixels:rasterPixels,raster_layers:rasterLayers,local_backup_valid:localBackupValid.current,local_backup_pending:!!localBackupPending.current,
      ...localBackupSample.current,...canonical,pending,
      dirty:local!==ack,
      deferred_version:deferredRemote.current?.version,visibility:document.hidden?"hidden":"visible"});
  };
  useEffect(()=>{
    if(rollbackEditor||!selfhostMode||demoMode||layoutEditing)return;
    const finish=selfhostStartBoardJournal(boardSummary.id,isBoardOwner?"owner":isStudent?"student":canEdit?"co_teacher":"observer");
    let firstFrame=0,paintFrame=0,startupFrame=0;
    let startupTimer:ReturnType<typeof setTimeout>|undefined;
    const frameSampler=createVisibleFrameSampler();
    if(initialPrepared){
      selfhostLogBoardSync(boardSummary.id,{event:"board_document_ready",elapsed_ms:Math.max(0,Math.round(initialPrepared.documentReadyAt-initialPrepared.startedAt))});
      firstFrame=requestAnimationFrame(()=>{paintFrame=requestAnimationFrame(()=>{
        if(!document.hidden)selfhostLogBoardSync(boardSummary.id,{event:"board_first_frame",elapsed_ms:Math.max(0,Math.round(performance.now()-initialPrepared.startedAt))});
      })});
      // Measure visible frame gaps for 30 seconds; no state updates or
      // per-frame serialization. Hidden intervals are not counted as stalls.
      const sample=(now:number)=>{
        frameSampler.sample(now,document.hidden);
        startupFrame=requestAnimationFrame(sample);
      };
      startupFrame=requestAnimationFrame(sample);
      startupTimer=setTimeout(()=>{
        cancelAnimationFrame(startupFrame);
        selfhostLogBoardSync(boardSummary.id,{event:"board_startup_performance",window_ms:30000,
          ...frameSampler.summary()});
      },30000);
    }
    // Measure real lesson activity after startup without a permanent idle
    // animation loop. Each local edit or incoming committed revision opens
    // a short sampling window; hidden/idle time never becomes a slow frame.
    const activeSampler=createVisibleFrameSampler();
    let activeFrame:number|null=null,activeUntil=0;
    const sampleActive=(now:number)=>{
      activeFrame=null;
      if(document.hidden){activeSampler.reset();return;}
      activeSampler.sample(now,false);
      if(now<activeUntil)activeFrame=requestAnimationFrame(sampleActive);
      else activeSampler.reset();
    };
    journalActivity.current=()=>{
      if(document.hidden)return;
      activeUntil=performance.now()+1000;
      if(activeFrame===null)activeFrame=requestAnimationFrame(sampleActive);
    };
    const stopActive=()=>{
      if(activeFrame!==null)cancelAnimationFrame(activeFrame);
      activeFrame=null;activeUntil=0;activeSampler.reset();
    };
    let longTasks:PerformanceObserver|undefined;
    if(typeof PerformanceObserver!=="undefined"&&PerformanceObserver.supportedEntryTypes?.includes("longtask")){
      try{
        longTasks=new PerformanceObserver(list=>{for(const entry of list.getEntries())recordBoardWork("long_task",entry.duration);});
        longTasks.observe({entryTypes:["longtask"]});
      }catch{longTasks?.disconnect();longTasks=undefined;}
    }
    const reportActive=()=>{
      for(const [phase,work] of workSamples.current){
        selfhostLogBoardSync(boardSummary.id,{event:"board_work_sample",work_phase:phase,
          count:Math.min(10000,work.count),elapsed_ms:Math.min(86400000,Math.round(work.total)),max_ms:Math.min(86400000,Math.round(work.max)),
          version:remoteVersion.current??undefined});
      }
      workSamples.current.clear();
      const sample=activeSampler.drain();
      if(sample.count)selfhostLogBoardSync(boardSummary.id,{event:"board_active_performance",
        version:remoteVersion.current??undefined,...sample});
    };
    journalDeferred.current=null;
    const visibility=()=>{
      frameSampler.reset();
      if(document.hidden){stopActive();reportActive();}
      selfhostLogBoardSync(boardSummary.id,{event:"visibility_changed",visibility:document.hidden?"hidden":"visible"});
    };
    journalSnapshot.current();
    const timer=setInterval(()=>{if(!document.hidden){reportActive();journalSnapshot.current()}},15000);
    document.addEventListener("visibilitychange",visibility);
    return()=>{longTasks?.disconnect();journalActivity.current=()=>{};stopActive();reportActive();cancelAnimationFrame(firstFrame);cancelAnimationFrame(paintFrame);cancelAnimationFrame(startupFrame);clearTimeout(startupTimer);clearInterval(timer);document.removeEventListener("visibilitychange",visibility);journalSnapshot.current();finish()};
  },[boardSummary.id,selfhostMode,demoMode,layoutEditing,authUser.id,isBoardOwner,isStudent,canEdit]);
  useEffect(()=>{
    if(demoMode||layoutEditing||!boardRealtimeAwake)return;
    if(rollbackEditor){
      const controller=new AbortController();
      let timer:ReturnType<typeof setTimeout>;
      const poll=async()=>{
        try{
          const row=await rollbackEditor.read(controller.signal);
          if(controller.signal.aborted)return;
          if(row.version>(remoteVersion.current??-1)&&!rollbackWriteBlocked.current)
            receiveRemote.current({board_id:row.board_id,version:row.version,document:row.document,
              updated_at:row.updated_at??"",updated_by:row.updated_by});
          setRealtimeStatus("online");
        }catch{if(!controller.signal.aborted)setRealtimeStatus("reconnecting")}
        finally{if(!controller.signal.aborted)timer=setTimeout(poll,700)}
      };
      void poll();
      return()=>{controller.abort();clearTimeout(timer)};
    }
    if(selfhostMode){
      return selfhostWatchDocument(boardSummary.id,()=>remoteVersion.current??-1,latest=>{
        if(!latest.document)return;
        if(latest.version>(remoteVersion.current??-1))journalActivity.current();
        const row={board_id:latest.board_id,version:latest.version,document:latest.document,
          updated_at:latest.updated_at??"",updated_by:latest.updated_by,committed_at_ms:latest.committed_at_ms,ink_cursors:latest.ink_cursors};
        // Foreign revisions still get the urgent paint path during input,
        // with or without a cursor. Same-account echoes also reconcile fully,
        // but do not force a second React commit in our own pointer frame.
        const peerCursor=row.ink_cursors?.some(cursor=>cursor.user_id!==authUser.id)??false;
        const urgent=peerCursor||(row.updated_by!==authUser.id&&row.version>(remoteVersion.current??-1)&&
          (!!gesture.current||!!eraserSession.current));
        return urgent?flushSync(()=>receiveRemote.current(row)):receiveRemote.current(row);
      },setRealtimeStatus,()=>deferredRemote.current?.version??-1);
    }
    return subscribeBoardDocument(
      boardSummary.id,row=>receiveRemote.current(row),setRealtimeStatus
    );
  },[boardSummary.id,layoutEditing,selfhostMode,demoMode,boardRealtimeAwake,rollbackEditor]);

  useEffect(() => rollbackEditor||layoutEditing||!(documentSyncEnabled)||adminHidden||!boardRealtimeAwake?()=>{}:trackBoardVisit(boardSummary.id),[boardSummary.id,layoutEditing,documentSyncEnabled,false,adminHidden,boardRealtimeAwake]);

  useEffect(()=>{
    if(rollbackEditor||!selfhostMode||demoMode||layoutEditing||!boardRealtimeAwake)return;
    let active=true,seq=0,pendingVersion=0;
    let timer:ReturnType<typeof setTimeout>|undefined;
    const clientId=createId();
    const channel=selfhostSubscribeBoard(boardSummary.id,()=>{},()=>{},event=>{
      if(!active||event.type!=="idle_timeout")return;
      if(document.hidden&&boardIdleExpired(boardBackgroundSince.current)){
        boardIdleSleeping.current=true;
        if(remoteRetryTimer.current){clearTimeout(remoteRetryTimer.current);remoteRetryTimer.current=null;}
        flushSave();
        boardResumePendingRef.current=false;setBoardResumePending(false);setBoardRealtimeAwake(false);
      }else if(!document.hidden)selfhostSetBoardBackground(boardSummary.id,null);
    });
    // The existing ACK wire type is retained solely as a bounded version
    // hint. It contains no points, shapes, erasures or speculative objects.
    // The receiver's document watcher verifies the version over the API.
    const flushHint=()=>{
      timer=undefined;
      if(!active||!pendingVersion)return;
      const version=pendingVersion;pendingVersion=0;
      channel.sendEvent({type:"ink_motion_ack",client_id:clientId,seq:++seq,version});
    };
    committedInkHint.current=version=>{
      if(!active)return;
      pendingVersion=Math.max(pendingVersion,version);
      if(timer===undefined)timer=setTimeout(flushHint,50);
    };
    return()=>{active=false;clearTimeout(timer);committedInkHint.current=null;channel();};
  },[selfhostMode,boardSummary.id,authUser.id,demoMode,layoutEditing,boardRealtimeAwake]);

  const motionAvailable=((selfhostMode))&&!authUser.isGuest&&!rollbackEditor&&!adminHidden&&canEdit;
  const motion=useBoardMotion(boardSummary.id,authUser.id,
    motionAvailable&&boardRealtimeAwake&&!layoutEditing&&realtimeStatus==="online",
    presenceUsers,remoteCursorStore,view,presenceColors);

  useEffect(()=>{
    return;



  },[false,boardSummary.id,adminInvisible]);

  useEffect(() => rollbackEditor||demoMode||layoutEditing||!boardRealtimeAwake?()=>{}:subscribeBoardPresence(
    boardSummary.id,
    { userId: authUser.id, name: authUser.name, role: boardSummary.role },
    rows=>{membershipTransition.current(rows);setPresenceUsers(rows);},
    !adminHidden,
  ), [boardSummary.id, boardSummary.role, authUser.id, authUser.name, adminHidden,demoMode,boardRealtimeAwake]);

  useEffect(() => {

    if(rollbackEditor||demoMode||layoutEditing||!boardRealtimeAwake)return;
    let active=true;
    const channel = connectBoardCursorChannel(
      boardSummary.id,
      { userId: authUser.id, name: authUser.name, role: boardSummary.role },
      cursor=>{if(active)remoteCursorStore.push(cursor)},
      true, // Keep the socket active independently of invisible mode; cursor emission is guarded at pointer-move.
      undefined, // Legacy overlay packets stay disabled; ordinary item motion has its own negotiated event.
      status=>{if(active)setInkDiagnostics(status)},
      false, // Never publish the obsolete separate stroke/eraser overlay.
    );
    cursorChannel.current = channel;
    return () => {
      active=false;
      cursorChannel.current = null;
      channel.close();
      remoteCursorStore.reset();pendingCommittedCursors.current.clear();
    };
  }, [boardSummary.id, boardSummary.role, authUser.id, authUser.name, layoutEditing, remoteCursorStore, setInkDiagnostics,demoMode,boardRealtimeAwake,false]);

  useEffect(() => {

    if(rollbackEditor||demoMode||layoutEditing||!boardRealtimeAwake)return;
    const channel = connectBoardViewControl(
      boardSummary.id,
      { userId: authUser.id, name: authUser.name },
      (command) => {
        const rect = board.current?.getBoundingClientRect();
        if (!rect) return;

        setView({
          x: rect.width / 2 - command.centerX * command.zoom,
          y: rect.height / 2 - command.centerY * command.zoom,
          zoom: command.zoom,
        });
        setNotice(`${command.senderName} переместил вас к своей области доски`);
      },
      (_teacherView) => { /* Continuous following removed; one-time focus remains supported. */ },
      (_guided) => { /* Deprecated follow broadcasts are ignored. */ },
    );

    viewControlChannel.current = channel;

    return () => {
      viewControlChannel.current = null;
      channel.close();
    };
  }, [boardSummary.id, authUser.id, authUser.name,demoMode,boardRealtimeAwake,false]);

  useEffect(() => {
    followTeacherRef.current = followTeacher;
  }, [followTeacher]);

  // Retire previews before paint once an authenticated document revision arrives.
  useLayoutEffect(()=>{
    const stale:string[]=[];
    for(const [id,baseline] of remoteLiveBases.current){
      const stored=itemById.get(id);
      if(!stored){stale.push(id);continue;}
      // Immutable unchanged objects keep identity across ink checkpoints.
      // Compare serialized content only for a newly allocated snapshot.
      if(stored===baseline.item)continue;
      if(JSON.stringify(stored)!==baseline.serialized)stale.push(id);
      else baseline.item=stored;
    }
    if(!stale.length)return;
    for(const id of stale){
      remoteLiveBases.current.delete(id);
      const timer=remoteLiveCleanup.current.get(id);
      if(timer)clearTimeout(timer);
      remoteLiveCleanup.current.delete(id);
    }
    setRemoteLiveItems(current=>{
      const updated={...current};
      for(const id of stale)delete updated[id];
      return updated;
    });
  },[itemById]);
  useEffect(() => {
    if(rollbackEditor||demoMode||layoutEditing||!boardRealtimeAwake)return;
    const channel = connectBoardWorkChannel(
      boardSummary.id,
      { userId: authUser.id, name: authUser.name, role: boardSummary.role },
      (state) => setRemoteWork((current) => ({ ...current, [state.userId]: state })),
      (userId) => setRemoteWork((current) => {
        if (!(userId in current)) return current;
        const next = { ...current };
        delete next[userId];
        return next;
      }),
      !adminHidden,
      (mutation)=>{
        // Versioned previews cannot overwrite a newer committed object or
        // apply to a stale base. Legacy unversioned packets remain visual-only.
        if(mutation.baseVersion!==undefined&&mutation.baseVersion!==(remoteVersion.current??0))return;
        const stored=getCurrentItemIndex(itemsRef.current).get(mutation.itemId);
        const liveLab=stored?.graphFigureId==="chem-experiment-free"&&!!stored.scienceLabBench;
        if(!stored||stored.locked||isInkItem(stored))return;
        if(!mutation.ops.length||JSON.stringify(mutation.ops).length>120000)return;
        const allowed=(path:string|number)=>liveLab&&path==="scienceLabBench"||isLiveBoardObjectField(path);
        if(mutation.ops.some(op=>!op.path.length||!allowed(op.path[0])||
          !["set","remove","append","upsert-id","remove-id"].includes(op.kind)))return;
        if(stored.kind==="table"){
          const gridOps=mutation.ops.filter(op=>(tableGridFields as readonly string[]).includes(String(op.path[0])));
          const usesIds=!!stored.tableRowIds||gridOps.some(op=>op.path[0]==="tableRowIds"||op.path[0]==="tableColIds");
          if(usesIds&&gridOps.length&&(
            gridOps.some(op=>op.path.length!==1||!["set","remove"].includes(op.kind))||
            tableGridFields.some(field=>!gridOps.some(op=>op.path[0]===field))))return;
        }
        let useDurableStudyBase=false;
        if(stored.kind==="checklist"||stored.kind==="quiz"||stored.kind==="flashcard"){
          const group=legacyStudyFields(stored.kind),answers=legacyStudyResponseFields(stored.kind);
          const ops=mutation.ops.filter(op=>group.includes(String(op.path[0])));
          if(ops.length){
            const complete=group.every(field=>ops.some(op=>op.path[0]===field))&&
              ops.every(op=>op.path.length===1&&["set","remove"].includes(op.kind));
            if(!complete){
              if(mutation.baseVersion===undefined||ops.some(op=>!answers.includes(String(op.path[0]))))return;
              useDurableStudyBase=true;
            }
          }
        }
        if(!remoteLiveBases.current.has(mutation.itemId))
          remoteLiveBases.current.set(mutation.itemId,{item:stored,serialized:JSON.stringify(stored)});
        setRemoteLiveItems(current=>{
          const base=useDurableStudyBase?stored:current[mutation.itemId]??stored;
          const labMutation=liveLab&&mutation.ops.every(op=>op.path[0]==="scienceLabBench");
          const preview=labMutation?
            applyLabLivePreview(stored,base,mutation.ops):
            applyEditorOps(base,mutation.ops);
          // Treat realtime as an untrusted visual hint, never as an
          // authoritative edit. Reject malformed objects before rendering.
          if(!preview||preview.kind!==stored.kind||preview.id!==stored.id||
             preview.graphFigureId!==stored.graphFigureId)return current;
          if(labMutation)return {...current,[mutation.itemId]:preview};
          if(preview.kind==="graph"&&(
            (preview.scienceMechanics&&!mechanicsValid(preview.scienceMechanics))||
            (preview.scienceOptics&&!validOptics(preview.scienceOptics))||
            (preview.scienceCircuit&&!circuitIsDocument(preview.scienceCircuit))||
            (preview.graphFigureId==="contour-atlas"&&!isSchoolDiagram(preview.schoolDiagram))))return current;
          // The same item parser used by saved boards rejects invalid shapes,
          // editor values and malformed subject payloads before they render.
          try{
            const validated=parseDocument(JSON.stringify({version:1,title:"",view:{x:0,y:0,zoom:1},items:[preview]})).items[0];
            if(!validated)return current;
            return {...current,[mutation.itemId]:validated};
          }catch{return current;}

        });
        const oldTimer=remoteLiveCleanup.current.get(mutation.itemId);
        if(oldTimer)clearTimeout(oldTimer);
        remoteLiveCleanup.current.set(mutation.itemId,setTimeout(()=>{
          remoteLiveBases.current.delete(mutation.itemId);
          remoteLiveCleanup.current.delete(mutation.itemId);
          setRemoteLiveItems(current=>{
            if(!current[mutation.itemId])return current;
            const next={...current};delete next[mutation.itemId];return next;
          });
        },15000));
      },
      (mutation)=>{
        // No broadcast may mutate board history, ownership, or saved content.
        // Unknown IDs and objects currently held by this user are ignored.
        const storedById=getCurrentItemIndex(itemsRef.current);
        const localIds=new Set(gesture.current?.ids??[]);
        const changed=mutation.items.filter(pose=>{
          const stored=storedById.get(pose.id);
          // A saved revision may overtake the separate broadcast socket.
          // Never render old coordinates over a newer authoritative object.
          return !!stored&&!localIds.has(pose.id)&&
            pose.origin===objectPoseOrigin(stored);
        });
        if(!changed.length)return;
        setRemoteObjectPoses(current=>{
          const next={...current};
          let applied=false;
          for(const pose of changed){
            const previous=current[pose.id];
            if(previous?.clientId===mutation.clientId&&previous.seq>=mutation.seq)continue;
            next[pose.id]={
              ...pose,clientId:mutation.clientId,seq:mutation.seq,
              updatedAt:Date.now(),finished:mutation.finished
            };
            applied=true;
          }
          return applied?next:current;
        });
      },
      ()=>remoteVersion.current??0,
      membershipCanSend,
    );
    workChannel.current = channel;
    return () => {
      workChannel.current = null;
      channel.close();
      for(const timer of remoteLiveCleanup.current.values())clearTimeout(timer);
      remoteLiveCleanup.current.clear();remoteLiveBases.current.clear();
      setRemoteLiveItems({});
      setRemoteObjectPoses({});
      setRemoteWork({});
    };
  }, [boardSummary.id, boardSummary.role, authUser.id, authUser.name, adminHidden,demoMode,boardRealtimeAwake,membershipRenderEpoch]);

  useEffect(() => {
    if(!adminHidden) workChannel.current?.publish(selected,
      editing??graphEditorId??(schoolEditorItem?.graphFigureId==="contour-atlas"?schoolEditorItem.id:null));
  }, [selected, editing,graphEditorId,schoolEditorItem, adminHidden]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const cutoff = Date.now() - 15000;
      const online = new Set(presenceUsers.map((user) => user.userId));
      setRemoteObjectPoses(current=>{
        const expired=Object.entries(current).filter(([,pose])=>
          Date.now()-pose.updatedAt>(pose.finished?12000:15000)).map(([id])=>id);
        if(!expired.length)return current;
        const next={...current};
        for(const id of expired)delete next[id];
        return next;
      });
      setRemoteWork((current) => {
        let changed = false;
        const next: Record<string, RemoteWorkState> = {};
        for (const [userId, state] of Object.entries(current)) {
          if (state.updatedAt >= cutoff && online.has(userId)) next[userId] = state;
          else changed = true;
        }
        return changed ? next : current;
      });
    }, 4000);
    return () => window.clearInterval(timer);
  }, [presenceUsers]);

  // Cross-socket ordering is not guaranteed: durable document updates may
  // arrive before the last transient preview packet. Never let a dropped FINAL
  // packet pin an old intermediate pose over already-saved geometry.
  useEffect(()=>{
    const byId=itemById;
    const stale=Object.entries(remoteObjectPoses).filter(([id,pose])=>{
      const stored=byId.get(id);
      return !stored || (
        objectPoseOrigin(stored)!==pose.origin &&
        !objectPoseMatches(pose,stored)
      );
    });
    if(stale.length){
      setRemoteObjectPoses(current=>{
        const next={...current};let changed=false;
        for(const [id,pose] of stale){
          if(current[id]!==pose)continue;
          delete next[id];changed=true;
        }
        return changed?next:current;
      });
    }
    const settled=Object.entries(remoteObjectPoses).filter(([id,pose])=>
      pose.finished&&byId.has(id)&&objectPoseMatches(pose,byId.get(id)!));
    if(!settled.length)return;
    // Let the 75ms CSS interpolation complete before switching from the
    // transient target to identical authoritative coordinates.
    const timer=window.setTimeout(()=>{
      setRemoteObjectPoses(current=>{
        let next:typeof current|null=null;
        for(const [id,pose] of settled){
          if(current[id]!==pose)continue;
          if(!next)next={...current};
          delete next[id];
        }
        return next??current;
      });
    },160);
    return()=>window.clearTimeout(timer);
  },[itemById,remoteObjectPoses]);

  const remoteWorkValues = useMemo(() => Object.values(remoteWork), [remoteWork]);
  const remoteWorkIndex = useMemo(() => {
    const editors = new Map<string, RemoteWorkState>();
    const selectors = new Map<string, RemoteWorkState[]>();
    let editingCount = 0;
    for (const state of remoteWorkValues) {
      if (state.editingId) { editors.set(state.editingId, state); editingCount++; }
      for (const itemId of state.selectedIds) {
        const list = selectors.get(itemId);
        if (list) list.push(state); else selectors.set(itemId, [state]);
      }
    }
    return { editors, selectors, editingCount };
  }, [remoteWorkValues]);
  const remoteEditorFor = (itemId: string) => remoteWorkIndex.editors.get(itemId);
  const remoteSelectorsFor = (itemId: string) => remoteWorkIndex.selectors.get(itemId) ?? [];
  const remoteEditingCount = remoteWorkIndex.editingCount;
  useEffect(() => {
    if (adminHidden || !canManageBoard) return;
    if (teacherViewBroadcastTimer.current) clearTimeout(teacherViewBroadcastTimer.current);

    teacherViewBroadcastTimer.current = setTimeout(() => {
      teacherViewBroadcastTimer.current = null;
      const rect = board.current?.getBoundingClientRect();
      if (!rect) return;
      const centerX = (rect.width / 2 - view.x) / view.zoom;
      const centerY = (rect.height / 2 - view.y) / view.zoom;
      viewControlChannel.current?.sendTeacherView(centerX, centerY, view.zoom);
    }, 90);

    return () => {
      if (teacherViewBroadcastTimer.current) {
        clearTimeout(teacherViewBroadcastTimer.current);
        teacherViewBroadcastTimer.current = null;
      }
    };
  }, [adminHidden, canManageBoard, view.x, view.y, view.zoom]);

  useEffect(() => {
    remoteCursorStore.retainOnline(new Set(presenceUsers.map(user=>user.userId)));
  }, [presenceUsers,remoteCursorStore]);

  const backgroundSettingsPanel=(
    <div id="lektrus-background-settings" className={"lektrus-background-settings"+(backgroundMenuDetached?" lektrus-background-detached":"")}
          role="group" aria-label="Настройки фона доски" onPointerDown={e=>e.stopPropagation()}>
          <div className="lektrus-background-head"><strong>Фон доски</strong>
            <button type="button" aria-label="Закрыть настройки фона" onClick={()=>setBackgroundMenuOpen(false)}><Icon name="close" size={16}/></button></div>
          {canManageBoard&&<label className="lektrus-background-sharing">
            <span><strong>Сделать общим</strong><small>{backgroundIsShared?"Виден всем участникам":"Только для вас"}</small></span>
            <input type="checkbox" role="switch" aria-label="Сделать фон общим для всех" checked={backgroundIsShared} onChange={e=>changeBackgroundSharing(e.target.checked)}/>
          </label>}
          <div className="lektrus-background-modes" aria-label="Тип фона">
            {(["dots","grid","plain"] as const).map(mode=><button type="button" key={mode}
              disabled={!canChangeBoardBackground} aria-pressed={visibleBoardBackground.mode===mode}
              className={visibleBoardBackground.mode===mode?"active":""} onClick={()=>updateBoardBackground({mode})}>
              <Icon name={mode==="dots"?"dots":mode==="grid"?"grid":"plain"} size={17}/>
              {mode==="dots"?"Точки":mode==="grid"?"Клетки":"Чистый"}</button>)}
          </div>
          <label className="lektrus-background-color">Цвет фона
            <span><LektrusColorPicker userId={authUser.id} compact label="Цвет фона доски" disabled={!canChangeBoardBackground}
              value={visibleBoardBackground.color} onChange={color=>updateBoardBackground({color})}/>
              <output>{visibleBoardBackground.color.toUpperCase()}</output></span></label>
          <label className="lektrus-background-opacity">Непрозрачность
            <span><input aria-label="Непрозрачность фона доски" type="range" min="0" max="100" step="5"
              disabled={!canChangeBoardBackground} value={visibleBoardBackground.opacity}
              onChange={e=>updateBoardBackground({opacity:Number(e.target.value)})}/>
              <output>{visibleBoardBackground.opacity}%</output></span></label>
          <div className="lektrus-background-footer">
            {canChangeBoardBackground
              ?<button type="button" onClick={()=>updateBoardBackground({mode:"dots",color:"#f7f7f8",opacity:100})}>Сбросить фон</button>
              :<small>{("Настройки задаёт преподаватель")}</small>}
            <small>{backgroundIsShared?"Общий фон":"Личный фон для каждого"}</small>
          </div>
        </div>
  );

  return (
    <div className={`app ${presentation ? "presentation-mode" : ""} ${!canEdit ? "viewer-mode" : ""} ${publicPresentation ? "public-presentation-mode" : ""}`}>
      {attachmentPreview&&<Suspense fallback={null}><AttachmentPreviewDialog preview={attachmentPreview} onClose={()=>setAttachmentPreview(null)}/></Suspense>}
      {isAppAdmin&&rolePreview!=="actual"&&
        <div className="lektrus-developer-role-banner" role="status">
          <span>Тест роли: <strong>{BOARD_ROLE_PREVIEW_LABELS[rolePreview]}</strong></span>
          <button type="button" onClick={()=>changeRolePreview("actual")}
            aria-label="Вернуть настоящую роль">Вернуть роль</button>
        </div>}
      {linkMediaOpen&&<div className="access-backdrop link-media-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setLinkMediaOpen(false)}}><section className="access-modal link-media-dialog"><div className="access-head"><div><h2>{linkMediaEditId?"Изменить мультимедиа":"Мультимедиа по ссылке"}</h2><p>Файл не загружается в Lektrus и не занимает Storage.</p></div><button onClick={()=>setLinkMediaOpen(false)}>×</button></div><label className="link-media-field"><span>Ссылка</span><input value={linkMediaUrl} onChange={e=>setLinkMediaUrl(e.target.value)} placeholder="YouTube, Vimeo, MP3, MP4 или другая http/https ссылка"/></label><label className="link-media-field"><span>Название</span><input value={linkMediaTitle} onChange={e=>setLinkMediaTitle(e.target.value)} placeholder="Необязательно"/></label><div className="link-media-support"><strong>Внутренний плеер</strong><span>YouTube и Vimeo открываются внутри доски. Прямые ссылки на MP3/MP4/WebM и другие поддерживаемые браузером файлы используют встроенный HTML5-плеер. Для остальных ссылок показывается безопасная карточка перехода.</span></div><div className="access-actions"><button onClick={()=>setLinkMediaOpen(false)}>Отмена</button><button className="boards-create" onClick={saveLinkMedia}>{linkMediaEditId?"Сохранить":"Добавить на доску"}</button></div></section></div>}

      {(!demoMode)&&sharing && <ShareDialog board={boardSummary} user={authUser} onClose={() => setSharing(false)}/>}
      {showAdminControls && developerSettingsOpen && <div className="access-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setDeveloperSettingsOpen(false)}}>
        <section className="access-modal" style={{width:"min(480px,calc(100vw - 24px))",maxHeight:"85vh",overflowY:"auto"}}>
          <div className="access-head"><div><h2>Настройки разработчика</h2><p>Диагностика только для администратора этой доски</p></div><button type="button" aria-label="Закрыть" onClick={()=>setDeveloperSettingsOpen(false)}>×</button></div>
          <div style={{display:"grid",gap:14,padding:"16px 0"}}>
            <div className="lektrus-developer-role-setting">
              <strong>Проверка роли на доске</strong>
              <div id="lektrus-developer-role-preview" className="lektrus-developer-role-options"
                role="group" aria-label="Тестовая роль пользователя">
                {(["teacher","student","guest"] as const).map(role=>
                  <button key={role} type="button"
                    className={(rolePreview as BoardRolePreview)===role?"active":""}
                    aria-pressed={(rolePreview as BoardRolePreview)===role}
                    onClick={()=>changeRolePreview(role)}>
                    {BOARD_ROLE_PREVIEW_LABELS[role]}
                  </button>)}
              </div>
              <div className="lektrus-developer-role-real">
                <span>Активно: <strong>{BOARD_ROLE_PREVIEW_LABELS[rolePreview]}</strong></span>
                <button type="button" disabled={rolePreview==="actual"}
                  onClick={()=>changeRolePreview("actual")}>Вернуть настоящую роль</button>
              </div>
              <small>Режим имитирует права и инструменты выбранной роли только на этой доске. Гость и ученик имеют одинаковые функции доски при одинаковом доступе.</small>
              <small>Настоящие права аккаунта, членство в доске и ограничения Supabase не меняются. Если реальный доступ только на просмотр, тестовые роли не дадут право записи.</small>
              <div className="lektrus-developer-role-permissions">
                <strong>Действующие разрешения</strong>
                <span>Редактирование доски: {canEdit?"разрешено":"только просмотр"}</span>
                <span>Создание и изменение заданий: {canCreateAssignments?"разрешено":"запрещено"}</span>
                <span>Выполнение контурной карты: {roleCapabilities.canAnswerContour?"разрешено":"только просмотр"}</span>
                <span>Название и предмет: {canChangeBoardMetadata?"доступно":"недоступно"}</span><span>Управление участниками: {canManageBoard?"владелец":"недоступно"}</span>
              </div>
            </div>
            <label style={{display:"flex",alignItems:"center",gap:10}}><input type="checkbox" checked={showInkDiagnostics} onChange={e=>changeDeveloperPref("showInkDiagnostics",e.target.checked)}/> Показывать отправку и получение штрихов</label>
            <label style={{display:"flex",alignItems:"center",gap:10}}><input type="checkbox" checked={showBoardDiagnostics} onChange={e=>changeDeveloperPref("showBoardDiagnostics",e.target.checked)}/> Показывать состояние доски и синхронизации</label>
            <label style={{display:"flex",alignItems:"center",gap:10}}><input type="checkbox" checked={showPerformanceDiagnostics} onChange={e=>changeDeveloperPref("showPerformanceDiagnostics",e.target.checked)}/> Показывать статистику объектов и масштаб</label>
            <div style={{fontSize:12,lineHeight:1.8,overflowWrap:"anywhere"}}><strong>Состояние Realtime:</strong> {realtimeStatus}<div><strong>Канал штрихов:</strong> <span ref={attachSettingsInkDiagnostics}/></div><div><strong>Объектов:</strong> {items.length}</div><div><strong>Активных участников:</strong> {visiblePresenceUsers.length}</div><div><strong>Версия документа:</strong> {remoteVersion.current ?? "неизвестна"}</div></div>
            <button type="button" className="boards-secondary" onClick={()=>void navigator.clipboard.writeText([`Доска: ${boardSummary.id}`,`Realtime: ${realtimeStatus}`,`Штрихи: ${inkDiagnostics.current}`,`Объектов: ${items.length}`,`Участников: ${visiblePresenceUsers.length}`,`Версия: ${remoteVersion.current ?? "unknown"}`].join("\\n")).then(()=>setNotice("Диагностика скопирована")).catch(()=>setNotice("Не удалось скопировать диагностику"))}>Скопировать диагностику</button>
          </div>
        </section>
      </div>}
      {studyOpen&&<div className="access-backdrop study-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget)setStudyOpen(false)}}><section className="access-modal study-modal" role="dialog" aria-modal="true" aria-label="Учебный режим"><div className="access-head"><div><h2>Учебный режим</h2><p>Пройдите мини-тесты и повторите карточки прямо на текущей доске</p></div><button onClick={()=>setStudyOpen(false)} aria-label="Закрыть">×</button></div><div className="study-tabs"><button className={studyTab==="quiz"?"active":""} onClick={()=>setStudyTab("quiz")}>Мини-тесты <b>{quizItems.length}</b></button><button className={studyTab==="flashcards"?"active":""} onClick={()=>setStudyTab("flashcards")}>Карточки <b>{flashcardItems.length}</b></button></div>{studyTab==="quiz"?<div className="study-quiz"><div className="study-summary"><article><b>{quizItems.length}</b><span>вопросов</span></article><article><b>{answeredQuizItems.length}</b><span>отвечено</span></article><article><b>{checkedQuizItems.length?`${correctQuizItems.length}/${checkedQuizItems.length}`:"—"}</b><span>результат</span></article><article><b>{checkedQuizItems.length?`${Math.round(correctQuizItems.length/checkedQuizItems.length*100)}%`:"—"}</b><span>точность</span></article></div>{quizItems.length===0?<div className="history-empty">На доске пока нет мини-тестов.</div>:<div className="study-question-list">{quizItems.map((item,index)=><article key={item.id} className={`study-question ${item.quizRevealed?"checked":""}`}><div><span>Вопрос {index+1}</span><strong>{item.text||"Вопрос"}</strong><small>{item.quizSelected==null?"Нет ответа":item.quizRevealed?(item.quizSelected===item.quizCorrect?"✓ Верно":"× Ошибка"):`Выбран ${String.fromCharCode(65+(item.quizSelected??0))}`}</small></div><button onClick={()=>{setStudyOpen(false);setSelected([item.id]);setView(v=>({...v,x:-(item.x+item.width/2)*v.zoom+window.innerWidth/2,y:-(item.y+item.height/2)*v.zoom+window.innerHeight/2}))}}>Показать</button></article>)}</div>}<div className="study-actions"><button className="primary" disabled={!answeredQuizItems.length} onClick={checkQuizResults}>Проверить ответы</button><button className="secondary" disabled={!answeredQuizItems.length&&!checkedQuizItems.length} onClick={resetAllQuizAnswers}>Пройти заново</button></div></div>:<div className="study-flashcards"><div className="study-summary"><article><b>{flashcardItems.length}</b><span>карточек</span></article><article><b>{knownFlashcards}</b><span>знаю</span></article><article><b>{againFlashcards}</b><span>повторить</span></article><article><b>{flashcardItems.length?`${Math.round(knownFlashcards/flashcardItems.length*100)}%`:"—"}</b><span>освоено</span></article></div>{currentStudyCard?<div className="study-card-stage"><div className="study-card-counter">{Math.min(studyCardIndex+1,flashcardItems.length)} / {flashcardItems.length}</div><div className="study-card-wrap"><FlashcardView item={currentStudyCard} onFlip={()=>flipFlashcard(currentStudyCard)}/></div><div className="study-card-grade"><button className="again" onClick={()=>markStudyCard("again")}>Повторить</button><button className="known" onClick={()=>markStudyCard("known")}>Знаю</button></div><div className="study-card-nav"><button onClick={()=>setStudyCardIndex(i=>(i-1+flashcardItems.length)%flashcardItems.length)}>← Предыдущая</button><button onClick={()=>setStudyCardIndex(i=>(i+1)%flashcardItems.length)}>Следующая →</button></div></div>:<div className="history-empty">На доске пока нет карточек.</div>}<div className="study-actions"><button className="secondary" disabled={!knownFlashcards&&!againFlashcards} onClick={resetFlashcardProgress}>Сбросить прогресс</button></div></div>}</section></div>}
      {discussionOpen&&<aside className="board-chat-drawer" role="complementary" aria-label="Чат доски"><div className="board-chat-head"><div><h2>Чат доски</h2><p>{title}</p></div><button className="board-chat-minimize" disabled={discussionBusy} onClick={()=>{setDiscussionOpen(false);setChatOpen(false)}} title="Свернуть чат" aria-label="Свернуть чат">−</button></div>{discussionError&&<div className="access-notice">{discussionError}</div>}<div className="discussions-list">{discussionBusy&&discussionRows.length===0&&<div className="history-empty">Загружаем…</div>}{!discussionBusy&&discussionRows.length===0&&<div className="history-empty">Сообщений пока нет. Напишите первое ниже.</div>}{discussionRows.filter(x=>!x.parent_id).map(row=>{const focused=discussionFocusId===row.id||discussionRows.some(x=>x.id===discussionFocusId&&x.parent_id===row.id);return <div id={`discussion-${row.id}`} className={`discussion-thread ${row.resolved?"resolved":""} ${focused?"focused":""}`} key={row.id}><article className="discussion-card"><div className="discussion-meta"><strong>{row.author_name}</strong><span>{new Date(row.created_at).toLocaleString("ru-RU")}{row.resolved?" · решено":""}</span></div><div className="discussion-body">{row.body}</div><div className="discussion-actions"><button onClick={()=>setDiscussionReplyTo(row.id)}>Ответить</button>{canEdit&&<button disabled={discussionBusy} onClick={()=>void toggleDiscussionResolved(row)}>{row.resolved?"Открыть снова":"Решено"}</button>}</div></article>{discussionRows.filter(x=>x.parent_id===row.id).map(reply=><article className={`discussion-card discussion-reply ${discussionFocusId===reply.id?"focused-reply":""}`} key={reply.id}><div className="discussion-meta"><strong>{reply.author_name}</strong><span>{new Date(reply.created_at).toLocaleString("ru-RU")}</span></div><div className="discussion-body">{reply.body}</div></article>)}</div>})}</div><div className="discussion-compose">{discussionReplyTo&&<div className="discussion-replying">Ответ на сообщение <button onClick={()=>setDiscussionReplyTo(null)}>отменить</button></div>}{discussionParticipants.length>0&&<div className="discussion-mentions"><span>Упомянуть:</span>{discussionParticipants.filter(x=>x.user_id!==authUser.id).slice(0,8).map(person=><button type="button" key={person.user_id} onClick={()=>insertDiscussionMention(person)}>@{person.display_name}</button>)}</div>}<textarea value={discussionDraft} onChange={e=>setDiscussionDraft(e.target.value)} maxLength={4000} placeholder={discussionReplyTo?"Напишите ответ…":"Сообщение в чат…"} onKeyDown={e=>{if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){e.preventDefault();void sendDiscussion()}}}/><button disabled={discussionBusy||!discussionDraft.trim()} onClick={()=>void sendDiscussion()}>Отправить</button><small>Ctrl+Enter · сообщения относятся только к этой доске</small></div></aside>}
      {historyOpen&&<div className="access-backdrop history-backdrop" onMouseDown={e=>{if(e.target===e.currentTarget&&!historyBusy)setHistoryOpen(false)}}><section className="access-modal history-modal" role="dialog" aria-modal="true" aria-label="История версий"><div className="access-head"><div><h2>История изменений</h2><p>Кто и что менял между серверными сохранениями</p></div><button disabled={historyBusy} onClick={()=>setHistoryOpen(false)} aria-label="Закрыть">×</button></div>{historyBusy&&<div className="history-empty">Загружаем…</div>}{historyError&&<div className="access-notice">{historyError}</div>}{!historyBusy&&!historyError&&historyRows.length===0&&<div className="history-empty">История пока пуста. Изменения появятся после серверного сохранения доски.</div>}<div className="history-list">{historyRows.map((entry,index)=>{const changes=entry.added_count+entry.removed_count+entry.changed_count;return <div className="history-row history-rich-row" key={entry.id}><div className="history-main"><div className="history-title-line"><strong>{index===0?"Текущая сохранённая":`Версия №${entry.version}`}</strong><span className="history-author">{entry.saved_by_name||"Участник"}</span></div><span>{new Date(entry.saved_at).toLocaleString("ru-RU")} · объектов: {entry.item_count}{entry.ink_count ? " · штрихов: "+entry.ink_count : ""}</span><div className="history-delta" aria-label="Изменения версии">{entry.added_count>0&&<b className="history-added">+{entry.added_count} добавлено</b>}{entry.changed_count>0&&<b className="history-changed">~{entry.changed_count} изменено</b>}{entry.removed_count>0&&<b className="history-removed">−{entry.removed_count} удалено</b>}{changes===0&&<b className="history-unchanged">Без изменений объектов</b>}</div></div>{canEdit&&(!isStudent||isBoardOwner)&&<button disabled={historyBusy||index===0} onClick={()=>void restoreHistoryVersion(entry)}>{index===0?"Текущая":"Восстановить"}</button>}</div>})}</div><p className="share-note">Хранятся последние 100 серверных снимков. Сводка сравнивает объекты с предыдущей версией. Восстановление создаёт новое состояние и не удаляет историю.</p></section></div>}
      {recentChangesOpen&&recentChanges.length>0&&!publicPresentation&&
         <aside className="board-recent-changes" aria-label="Последние изменения доски">
           <div className="board-recent-head">
             <div><strong>Последние изменения</strong><small>{recentNewCount>0 ? "Новых с прошлого посещения: "+recentNewCount : "Последние сохранённые версии"}</small></div>
             <button type="button" aria-label="Скрыть последние изменения" onClick={()=>setRecentChangesOpen(false)}>×</button>
           </div>
           <div className="board-recent-list">
             {recentChanges.map(entry=><div key={entry.id} className="board-recent-row">
               <strong>{entry.saved_by_name||"Участник"}</strong>
               <span>{new Date(entry.saved_at).toLocaleString("ru-RU")} · версия №{entry.version}</span>
               <small>
                 {entry.added_count+entry.changed_count+entry.removed_count>0
                   ? [
                      entry.added_count>0 ? "+"+entry.added_count+" добавлено" : "",
                      entry.changed_count>0 ? entry.changed_count+" изменено" : "",
                      entry.removed_count>0 ? entry.removed_count+" удалено" : ""
                     ].filter(Boolean).join(" · ")
                   : "Сохранённое состояние доски"}
               </small>
             </div>)}
           </div>
           <button type="button" className="board-recent-full" onClick={()=>{setRecentChangesOpen(false);void openHistory()}}>Вся история изменений</button>
         </aside>}
      {publicPresentation&&<div className="public-presentation-badge">Публичная презентация · ← → для навигации · F — полный экран</div>}
      {!online&&<div className="offline-banner" role="status"><strong>Офлайн</strong><span>{("Можно продолжать работу с уже открытой локальной доской. Серверная синхронизация возобновится после подключения.")}</span></div>}{updateReady&&<div className="update-banner" role="status"><span>Доступна новая версия Lektrus.</span><button type="button" onClick={applyUpdate}>Обновить</button><button type="button" className="secondary" onClick={()=>setUpdateReady(null)}>Позже</button></div>}<header className={`topbar lectris-layout-${lectrisLayout}`}>
        <div className="topbar-left">
          <button
            className="back-to-boards board-home-button"
            type="button"
            onClick={() => {
              void saveBeforeLeaving(false);
            }}
            disabled={leavingBoard}
            title={authUser.guestBoardId?"Выйти из гостевого сеанса":"Вернуться к списку досок"}
          >
            {leavingBoard?"Сохраняем…":authUser.guestBoardId?"← Выйти":"← Доски"}
          </button>
          {canChangeBoardMetadata?<input
            aria-label="Название доски"
            className="board-title"
            value={title}
            onChange={(e) => { if (canChangeBoardMetadata) setTitle(e.target.value); }}
            onKeyDown={(e) => {e.stopPropagation();}}
            onFocus={() => {

              setSpace(false);
              end(true);
            }}
            maxLength={(300)}
          />:<div className="lektrus-board-identity">
            <h1 className="lektrus-board-title-static" title={title}>{title}</h1>
            <div className="lektrus-board-subject-static" title={lectrisBoardOrganization.subject||"Без предмета"} aria-label={"Предмет: "+(lectrisBoardOrganization.subject||"Без предмета")}><span className="lektrus-board-subject-value">{lectrisBoardOrganization.subject||"Без предмета"}</span></div>
          </div>}
          {authUser.isGuest&&realBoardUI&&<span className="guest-session-badge" title="Временная гостевая сессия">Гость · {authUser.name}</span>}
          {canChangeBoardMetadata&&<LektrusSubjectPicker value={lectrisBoardOrganization.subject} options={subjectCategories.filter(Boolean)} onChange={changeBoardSubject}/>}

        </div>
        <div className="topbar-right">
          {!layoutEditing&&!publicPresentation&&(showAdminControls)&&onAdminInvisibleChange&&<button type="button" className="board-admin-visibility compact-top-action" aria-label="Невидимка" aria-pressed={adminInvisible} title={adminInvisible?"Невидимка включена · показать присутствие":"Присутствие видно · включить невидимку"} onClick={()=>onAdminInvisibleChange(!adminInvisible)}><Icon name={adminInvisible?"eye-off":"eye"} size={17}/></button>}
          {rollbackEditor&&<><LegacyRetainedRecoveryMenu key={boardSummary.id+":"+authUser.id} board={boardSummary.id} account={authUser.id}/>
            <InkRetainedRecoveryMenu board={boardSummary.id} account={authUser.id} writer="application-ink-v1"/></>}
          {!layoutEditing&&!publicPresentation&&!canEdit&&<span className="board-access-status" role="status" aria-label={membershipRecovering?"Проверяем права доступа":"Только просмотр"} title={membershipRecovering?"Проверяем новые права доступа":boardSummary.planReadOnly?"Только просмотр · выберите эту доску в разделе «Тарифы»":"Только просмотр · наблюдатель"}><Icon name="eye" size={16}/><span>{membershipRecovering?"Проверяем доступ…":"Только просмотр"}</span></span>}
          {!layoutEditing&&canEdit&&adminMaintenance&&rolePreview==="actual"&&<span className="board-access-status is-admin" role="status" title="Изменения сохраняются от вашего имени"><Icon name="settings" size={16}/><span>Администратор</span></span>}
          <details className="lectris-layout-picker" data-dismiss-outside>
            <summary title="Настройки и раскладка доски" aria-label="Настройки и раскладка доски"><Icon name="settings" size={17}/></summary>
            <div className="lectris-layout-menu">
              <strong>Рабочая раскладка</strong>
              {([["standard","Стандартная"],["lesson","Проведение урока"],["focus","Фокус на доске"]] as const).map(([id,label])=>
                <button type="button" key={id} className={lectrisLayout===id?"active":""}
                  onClick={e=>{setLectrisLayout(id);e.currentTarget.closest("details")?.removeAttribute("open")}}>
                  <span aria-hidden="true">{lectrisLayout===id?"✓":"○"}</span>{label}
                </button>)}
              {lectrisSavedLayouts.length>0&&<div className="lectris-layout-custom">
                <small>МОИ РАСКЛАДКИ</small>
                {lectrisSavedLayouts.map(entry=><div key={entry.id} className="lectris-layout-saved-row">
                  <button type="button" onClick={e=>{applyLectrisSavedLayout(entry);e.currentTarget.closest("details")?.removeAttribute("open")}}>
                    <span aria-hidden="true">▦</span>{entry.name}
                  </button>
                  <button type="button" aria-label={"Удалить раскладку "+entry.name} title="Удалить сохранённую раскладку"
                    disabled={!canEdit} onClick={()=>setLectrisSavedLayouts(prev=>prev.filter(p=>p.id!==entry.id))}>×</button>
                </div>)}
              </div>}
              <div className="lectris-layout-save">
                <input type="text" aria-label="Название новой раскладки" placeholder="Название раскладки"
                  maxLength={40} value={lectrisLayoutName} onChange={e=>setLectrisLayoutName(e.target.value)}
                  onKeyDown={e=>{e.stopPropagation();if(e.key==="Enter"){e.preventDefault();saveLectrisLayout()}}}/>
                <button type="button" className="lectris-panel-entry" onClick={e=>{setLectrisPanelSettingsOpen(true);e.currentTarget.closest("details")?.removeAttribute("open")}}>Расположение панелей…</button>
                <button type="button" disabled={!canEdit||!lectrisLayoutName.trim()} onClick={saveLectrisLayout}>Сохранить текущую</button>
                <button type="button" onClick={()=>{setLectrisLayout("standard");setLectrisPinned(lectrisDefaultPinned);setLectrisPanelLayout({...defaultLectrisPanelLayout});setDesktopToolsExpanded(false)}}>Восстановить по умолчанию</button>
              </div>
              <button type="button" className="lectris-interface-settings-entry" onClick={e=>{setControlSettingsOpen(true);e.currentTarget.closest("details")?.removeAttribute("open")}}><Icon name="settings" size={16}/>Управление и интерфейс<span aria-hidden="true">→</span></button>
            </div>
          </details>{installState.eligible&&installState.available&&!installState.installed&&<button type="button" className="install-app-button" disabled={installState.busy} onClick={()=>void installApp()} title="Установить Lektrus на устройство">{isCoarsePointer?"Установить приложение":"Установить"}</button>}
          {(documentSyncEnabled) && <details className="presence-menu" data-dismiss-outside ref={visitPresenceMenuRef}>
            <summary title={realtimeStatus === "online" ? "Подключено · пользователи на доске" : realtimeStatus === "reconnecting" ? "Подключение к доске..." : "Нет подключения"}>
              <span className={`presence-live-dot connection-${realtimeStatus}`} aria-hidden="true"/>
              <span className="presence-count">{realtimeStatus==="online"?visiblePresenceUsers.length:"…"}</span>
            </summary>
            <div className="presence-popover">
              <div className="presence-popover-head">
                <strong>Сейчас на доске</strong>
                {canManageBoard && visiblePresenceUsers.some((user) => user.userId !== authUser.id) && <button
                  type="button"
                  className="presence-gather-button"
                  title="Переместить всех остальных участников к вашей текущей области доски"
                  onClick={() => {
                    const rect = board.current?.getBoundingClientRect();
                    if (!rect) return;

                    const center = world({ x: rect.width / 2, y: rect.height / 2 });
                    const targets = visiblePresenceUsers.filter((user) => user.userId !== authUser.id);


                    for (const user of targets) {
                      viewControlChannel.current?.sendFocus(user.userId, center.x, center.y, view.zoom);
                    }

                    setNotice(targets.length === 1 ? "Участник перемещён к вам" : `Участники перемещены к вам: ${targets.length}`);
                  }}
                >
                  Собрать всех
                </button>}
              </div>
              {(documentSyncEnabled)&&canManageBoard&&<button type="button" className="presence-visit-link" onClick={()=>{visitPresenceMenuRef.current?.removeAttribute("open");setVisitHistoryOpen(true);void loadVisitHistory()}}>История посещений <span>↗</span></button>}
              {visiblePresenceUsers.length ? visiblePresenceUsers.map((user) => <div className="presence-person" key={user.userId}>
                <span className="presence-avatar" data-participant-color aria-hidden="true" style={{"--participant-color":presenceColors.get(user.userId)??fallbackParticipantColor(user.userId)} as CSSProperties}><UserAvatar/></span>
                <span className="presence-person-copy">
                  <b>{user.name}{user.userId === authUser.id ? " · Вы" : ""}</b>
                  <small>{user.participantRole?PARTICIPANT_ROLE_LABELS[user.participantRole]:BOARD_ROLE_LABELS[user.role]}{remoteWork[user.userId]?.editingId ? " · редактирует объект" : remoteWork[user.userId]?.selectedIds.length ? ` · выбрано: ${remoteWork[user.userId].selectedIds.length}` : ""}</small>
                </span>
                {canManageBoard && user.userId !== authUser.id && <button
                  type="button"
                  className="presence-focus-button"
                  title={`Переместить экран пользователя ${user.name} к вашей текущей области доски`}
                  onClick={() => {
                    const rect = board.current?.getBoundingClientRect();
                    if (!rect) return;
                    const center = world({ x: rect.width / 2, y: rect.height / 2 });

                    viewControlChannel.current?.sendFocus(user.userId, center.x, center.y, view.zoom);
                    setNotice(`${user.name}: экран перемещён к вам`);
                  }}
                >
                  Ко мне
                </button>}
              </div>) : (adminHidden ? <div className="presence-person presence-person-empty"><span className="presence-person-copy"><b>Других участников нет</b><small>Невидимка включена · вы не отображаетесь другим</small></span></div> : (<div className="presence-person">
                <span className="presence-avatar" aria-hidden="true"><UserAvatar/></span>
                <span className="presence-person-copy">
                  <b>{authUser.name} · Вы</b>
                  <small>{boardSummary.participantRole?PARTICIPANT_ROLE_LABELS[boardSummary.participantRole]:BOARD_ROLE_LABELS[boardSummary.role]}</small>
                </span>
              </div>))}
            </div>
          </details>}
          {visitHistoryOpen&&<BoardVisitHistoryDialog boardTitle={boardSummary.title} visits={visitRows} loading={visitLoading} error={visitError} onClose={()=>setVisitHistoryOpen(false)} onRefresh={()=>void loadVisitHistory()}/>}
          {remoteEditingCount > 0 && <span className="collab-editing-status" title="Сейчас другие участники редактируют объекты">
            ✎ {remoteEditingCount}
          </span>}
          {(!demoMode)&&canManageBoard && <button className="lesson-button board-invite-button compact-top-action" aria-label="Добавить участника" title="Добавить участника" onClick={() => setSharing(true)}><svg className="top-action-svg add-person-svg" viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="3"/><path d="M3.5 18c.5-3.2 2.5-5 5.5-5s5 1.8 5.5 5"/><path d="M18 7v6M15 10h6"/></svg></button>}
          {discussionEnabled && <button type="button" className={`lesson-button board-chat-button ${chatOpen ? "active" : ""}`} onClick={()=>void openDiscussions()} title="Чат этой доски" aria-label={`Чат этой доски${chatUnread?` · новых сообщений ${chatUnread}`:""}`}><Icon name="comments" size={16}/><span>Чат</span>{chatUnread>0&&<b className="top-badge">{chatUnread>99?"99+":chatUnread}</b>}</button>}
          <details className="topbar-more-menu" data-dismiss-outside>
            <summary className="top-button topbar-more-trigger" title="Дополнительные действия" aria-label="Дополнительные действия"><Icon name="more" /></summary>
            <div className="topbar-more-popover">
              <div className="lektrus-board-menu-pager" aria-label="Прокрутка действий доски">
                {([-1,1] as const).map(direction=><button type="button" key={direction} data-menu-page={direction===1?"next":"previous"} aria-label={direction===1?"Следующие действия":"Предыдущие действия"} onClick={event=>{
                  const menu=event.currentTarget.closest<HTMLElement>(".topbar-more-popover");
                  const pager=event.currentTarget.parentElement;
                  if(menu&&pager)menu.scrollTop+=direction*Math.max(24,menu.clientHeight-pager.offsetHeight-16);
                }}>{direction===1?"↓ Далее":"↑ Назад"}</button>)}
              </div>
              <button type="button" className="lektrus-controls-menu-entry" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setControlSettingsOpen(true)}}><Icon name="settings" size={17}/><span>Управление доской</span></button>
              <div className="topbar-menu-account">
                <span className="account-avatar" aria-hidden="true"><UserAvatar/></span>
                <span><strong>{authUser.name}</strong><small>{boardSummary.participantRole?PARTICIPANT_ROLE_LABELS[boardSummary.participantRole]:BOARD_ROLE_LABELS[boardSummary.role]}{authUser.email?` · ${authUser.email}`:""}</small></span>
              </div>
              <div className="topbar-menu-section">
                {canEdit&&<button type="button" className="lektrus-background-menu-entry" aria-controls="lektrus-background-settings" aria-expanded={backgroundMenuOpen&&backgroundMenuDetached} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setBackgroundMenuDetached(true);setBackgroundMenuOpen(true)}}><Icon name="grid" size={16}/><span>Фон доски</span></button>}
                {false}
                {(quizItems.length>0||flashcardItems.length>0)&&<button onClick={()=>setStudyOpen(true)}><Icon name="quiz" size={16}/><span>Учебный режим</span><b>{quizItems.length+flashcardItems.length}</b></button>}
                {!authUser.isGuest&&<button type="button" title={(undefined)} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");void openHistory()}}><Icon name="reset" size={16}/><span>История изменений</span></button>}
                <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");startPresentation()}}><Icon name="present" size={16}/><span>Презентация</span></button>
                <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");void exportItemsToPng("all")}}><Icon name="download" size={16}/><span>Экспорт PNG</span></button>
                {canSaveTemplate&&<button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");openSaveTemplate()}}><Icon name="templates" size={16}/><span>Сохранить как шаблон</span></button>}
                <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setShortcutsOpen(v=>!v)}}><Icon name="keyboard" size={16}/><span>Горячие клавиши</span></button>
                <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setSearchOpen(v=>!v)}}><Icon name="search" size={16}/><span>Поиск по доске</span></button>
                <button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");setLayersOpen(v=>!v)}}><Icon name="layers" size={16}/><span>Слои и объекты</span></button>
                {canEdit&&<><button type="button" disabled={usePersonalUndo?!personalUndoAvailable():index.current===0} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");undo(-1)}}><Icon name="undo" size={16}/><span>Отменить</span><b>Ctrl+Z</b></button>
                <button type="button" disabled={usePersonalUndo?!personalRedoAvailable():index.current===history.current.length-1} onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");undo(1)}}><Icon name="redo" size={16}/><span>Повторить</span><b>Ctrl+Y</b></button></>}
              </div>
              <div className="topbar-menu-section">
                {null}
                {selfhostMode&&!demoMode&&!layoutEditing&&!rollbackEditor&&<LegacyRetainedRecoveryMenu key={boardSummary.id+":"+authUser.id+":permission"} board={boardSummary.id} account={authUser.id} permission volatileRaw={membershipVolatileDraft} inline/>}
                {(canEdit&&!demoMode)&&<button disabled={importBusy} onClick={()=>{finishEdit();fileInput.current?.click()}}><Icon name="open" size={16}/><span>Импорт доски</span></button>}
                {canEdit&&previous&&<button onClick={()=>{if(window.confirm("Вернуть доску, сохранённую перед последним импортом? Текущие изменения заменятся.")&&applyDocument(previous)){setNotice("Доска до импорта восстановлена")}}}><Icon name="undo" size={16}/><span>Вернуть до импорта</span></button>}
                <button onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");void exportBoard()}}><Icon name="download" size={16}/><span>Скачать копию</span></button>
              </div>
              {showAdminControls && <div className="topbar-menu-section">
                <button type="button" onClick={()=>setDeveloperSettingsOpen(true)}><Icon name="settings" size={16}/><span>Настройки разработчика</span></button>
                {((selfhostMode&&!demoMode))&&!layoutEditing&&<button type="button" onClick={e=>{e.currentTarget.closest("details")?.removeAttribute("open");void exportSyncJournal()}}><Icon name="download" size={16}/><span>Выгрузить журнал синхронизации</span></button>}
              </div>}
              <div className="topbar-menu-section">
                <button className="topbar-menu-danger" disabled={leavingBoard} onClick={()=>void saveBeforeLeaving(true)}><Icon name="close" size={16}/><span>{(demoMode?"Закрыть демо":"Выйти из аккаунта")}</span></button>
              </div>
            </div>
          </details>
          <input
            ref={mediaInput}
            type="file"
            accept={("image/*,.pdf,application/pdf")}
            multiple
            hidden
            aria-label="Добавить фото или PDF"
            onChange={async (e) => {
              const files = Array.from(e.target.files ?? []) as File[];
              e.target.value = "";
              if (!files.length) return;
              try {
                for (let i = 0; i < files.length; i++) await addMediaFile(files[i], undefined, i * 24);
                setNotice(isStudent?(files.length===1?"Вложение отправлено на согласование":`Отправлено на согласование: ${files.length}`):(files.length === 1 ? "Файл добавлен на доску" : `Добавлено файлов: ${files.length}`));
              } catch (error) {
                setNotice(error instanceof Error ? error.message : "Не удалось добавить файл");
              }
            }}
          />
          <input
            ref={fileInput}
            type="file"
            accept=".orboard,.json,application/json"
            hidden
            aria-label="Файл резервной копии"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void importBoard(file);
            }}
          />
        </div>
      </header>
      <main ref={boardAiWorkspace} className={`workspace lectris-layout-${lectrisLayout} lectris-tools-${lectrisPanelLayout.toolbarSide} lectris-quick-${lectrisPanelLayout.quickPosition} lectris-inspector-${lectrisPanelLayout.inspectorSide} lectris-editor-${lectrisPanelLayout.editorPosition}${showBoardAi&&boardAiOpen&&aiRenderedScope.current===aiScope?` board-ai-open board-ai-${aiPanel.layout.mode}${boardAiCollapsed?" board-ai-collapsed":""}`:""}`} style={{"--lectris-inspector-width":`${lectrisPanelLayout.inspectorWidth}px`,"--board-ai-reserve-right":`${aiPanel.layout.reserveRight}px`,"--board-ai-reserve-bottom":`${aiPanel.layout.reserveBottom}px`} as CSSProperties}>
        {canEdit&&backgroundMenuOpen&&backgroundMenuDetached&&backgroundSettingsPanel}
        {(!boardRealtimeAwake||boardResumePending)&&<div className="lektrus-board-idle-indicator" role="status" aria-live="polite">
          {boardResumePending?"Подключаемся и сверяем изменения доски…":"Соединение приостановлено · коснитесь доски для продолжения"}
        </div>}
        {controlSettingsOpen&&<div className="access-backdrop"
         onPointerDown={e=>{if(e.target===e.currentTarget)setControlSettingsOpen(false)}}>
         <section className="access-modal lektrus-control-settings" role="dialog" aria-modal="true"
          aria-label="Настройки доски" onPointerDown={e=>e.stopPropagation()}>
          <header className="lektrus-controls-head">
           <div><small>НАСТРОЙКИ ДОСКИ</small><h2>Управление и интерфейс</h2>
            <p>Личные настройки только на этом устройстве. Другие участники их не увидят.</p></div>
           <button type="button" aria-label="Закрыть настройки" onClick={()=>setControlSettingsOpen(false)}>×</button>
          </header>
          <div className="lektrus-controls-body">
           <section className="lektrus-controls-section">
            <div className="lektrus-controls-section-title"><span>1</span>
             <div><strong>Колесо мыши и тачпад</strong><small>Выберите привычный способ перемещения по доске.</small></div>
            </div>
            <div className="lektrus-controls-modes" role="group" aria-label="Основное действие колеса">
             {([["zoom","Масштаб","Колесо изменяет масштаб. Ctrl + колесо прокручивает доску."],
               ["scroll","Прокрутка","Колесо прокручивает доску. Ctrl + колесо изменяет масштаб."]] as const)
               .map(([value,label,description])=><button type="button" key={value}
                aria-pressed={controlSettings.wheel===value}
                className={controlSettings.wheel===value?"active":""}
                onClick={()=>setControlSettings(v=>({...v,wheel:value}))}>
                <b>{controlSettings.wheel===value?"● ":"○ "}{label}</b><span>{description}</span>
               </button>)}
            </div>
           </section>
           <section className="lektrus-controls-section">
            <div className="lektrus-controls-section-title"><span>2</span>
             <div><strong>Скорость управления</strong>
              <small>1× означает обычную скорость. Можно настроить отдельно.</small></div>
            </div>
            <div className="lektrus-controls-sliders">
             <label><span>Масштабирование <output>{controlSettings.zoomSpeed.toFixed(1)}×</output></span>
              <input type="range" min=".4" max="3" step=".2" value={controlSettings.zoomSpeed}
               onChange={e=>setControlSettings(v=>({...v,zoomSpeed:Number(e.target.value)}))}/>
             </label>
             <label><span>Перемещение <output>{controlSettings.panSpeed.toFixed(1)}×</output></span>
              <input type="range" min=".4" max="3" step=".2" value={controlSettings.panSpeed}
               onChange={e=>setControlSettings(v=>({...v,panSpeed:Number(e.target.value)}))}/>
             </label>
            </div>
           </section>
           <section className="lektrus-controls-section">
            <div className="lektrus-controls-section-title"><span>3</span>
             <div><strong>Направление жестов</strong><small>Измените только то, что неудобно в работе.</small></div>
            </div>
            <label className="lektrus-controls-check"><input type="checkbox" checked={controlSettings.invertZoom}
             onChange={e=>setControlSettings(v=>({...v,invertZoom:e.target.checked}))}/>
             <span><b>Обратное масштабирование</b><small>Поменять направление увеличения и уменьшения.</small></span>
            </label>
            <label className="lektrus-controls-check"><input type="checkbox" checked={controlSettings.horizontalShift}
             onChange={e=>setControlSettings(v=>({...v,horizontalShift:e.target.checked}))}/>
             <span><b>Shift + колесо: горизонтально</b>
              <small>Быстро передвигаться по доске влево и вправо.</small></span>
            </label>
           </section>
           <section className="lektrus-controls-section lektrus-controls-section--layout">
            <div className="lektrus-controls-section-title"><span>4</span>
             <div><strong>Рабочее пространство</strong><small>Где находятся панели и инструменты.</small></div>
            </div>
            <button type="button" className="lektrus-controls-layout-entry"
             onClick={()=>{setControlSettingsOpen(false);setLectrisPanelSettingsOpen(true)}}>
             Настроить расположение панелей <span aria-hidden="true">→</span>
            </button>
            <label className="lektrus-controls-check"><input type="checkbox" checked={snapEnabled}
             onChange={e=>{setSnapEnabled(e.target.checked);clearGuides()}}/>
             <span><b>Привязка объектов к сетке и направляющим</b>
              <small>{snapEnabled?"Включена для текущего сеанса доски":"Выключена — объекты перемещаются свободно"}</small></span>
            </label>
           </section>
           {motionAvailable&&<section className="lektrus-controls-section">
            <label className="lektrus-controls-check"><input type="checkbox" checked={motion.allowed}
              onChange={e=>motion.setAllowed(e.target.checked)}/>
              <span><b>Прямое соединение на этом занятии · {motion.online?"WebRTC":"WebSocket"}</b>
               <small>Для двух участников с правом редактирования. Включите у обоих для ускорения курсора и следа пера. Участники могут видеть IP-адреса друг друга. Используется Google STUN. Изменения сохраняются на сервере.</small></span>
            </label>
           </section>}
           <p className="lektrus-controls-note">На сенсорном экране жест двумя пальцами продолжает работать независимо. Настройки применяются сразу и сохраняются автоматически.</p>
          </div>
          <footer><button type="button" onClick={()=>{motion.setAllowed(false);setControlSettings({...defaultControlSettings})}}>По умолчанию</button><button type="button" className="primary"
           onClick={()=>setControlSettingsOpen(false)}>Готово</button></footer>
         </section></div>}
        {lectrisPanelSettingsOpen&&<LectrisPanelSettings value={lectrisPanelLayout} onChange={setLectrisPanelLayout} onClose={()=>setLectrisPanelSettingsOpen(false)}/>}

        {canEdit && !objectEditorOpen && !presentation && selectedItems.length===0 && <LectrisQuickProperties userId={authUser.id}
          item={singleSelected} selectionCount={selectedItems.length} tool={tool}
          color={tool === "marker" ? markerColor : tool === "pen" ? penColor : color}
          weight={weight} markerWeight={markerWeight} eraserSize={eraserSize} eraserMode={eraserMode} onEraserMode={setEraserMode}
          canModify={canEdit && !selectionLocked && !(singleSelected && isStudent && structurallyLockedForStudent(singleSelected) && singleSelected.graphFigureId!=="contour-atlas")}
          canEditContent={(singleSelected?.kind!=="image"||canCropImage(singleSelected))&&(singleSelected?.kind!=="fraction"||canEditFractionDefinition(singleSelected))&&(singleSelected?.kind!=="graph"||canOpenGraphContentEditor(singleSelected))}
          inspectorOpen={lectrisInspectorOpen} onInspectorOpen={()=>setLectrisInspectorOpen(v=>!v)}
          onDeselect={()=>{setSelected([]);setLectrisInspectorOpen(false)}}
          onEdit={lectrisEditSelected} onDuplicate={duplicateSelected} onDelete={deleteSelected}
          onPatch={lectrisPatchSelected}
          onColor={tool === "marker" ? setMarkerColor : tool === "pen" ? setPenColor : setColor}
          onWeight={setWeight}
          onMarkerWeight={setMarkerWeight} onEraserSize={setEraserSize}/>}
        {canEdit && lectrisInspectorOpen && singleSelected && !isInkItem(singleSelected) && !objectEditorOpen && !presentation &&
          <LectrisObjectInspector key={singleSelected.id} item={singleSelected} userId={authUser.id}
            pdfPageCount={pdfPageCount}
            canModify={canEdit && !singleSelected.locked && !(isStudent && structurallyLockedForStudent(singleSelected) && singleSelected.graphFigureId!=="contour-atlas")}
            canEditContent={(singleSelected.kind!=="image"||canCropImage(singleSelected))&&(singleSelected.kind!=="fraction"||canEditFractionDefinition(singleSelected))&&(singleSelected.kind!=="graph"||canOpenGraphContentEditor(singleSelected))}
            canToggleLock={canChangeObjectLocks}
            onClose={()=>setLectrisInspectorOpen(false)} onPatch={lectrisPatchSelected}
            onEdit={lectrisEditSelected} onDuplicate={duplicateSelected} onDelete={deleteSelected}/>}

        {canEdit&&!presentation&&!objectEditorOpen&&<div className="mobile-undo-redo" role="group" aria-label="История изменений" onPointerDown={e=>e.stopPropagation()}>
          {isStudent&&<div className="student-board-mode" title="Можно писать и решать задания. Создание заданий доступно преподавателю.">{roleCapabilities.isGuestPreview||authUser.isGuest?"Гость · ученик":"Режим ученика"}</div>}
          <button type="button" disabled={usePersonalUndo?!personalUndoAvailable():index.current === 0} onClick={() => undo(-1)} aria-label="Отменить" title={isStudent&&!isBoardOwner?"Отменить своё действие · Ctrl+Z":"Отменить · Ctrl+Z"}><Icon name="undo" size={19}/></button>
          <button type="button" disabled={usePersonalUndo?!personalRedoAvailable():index.current === history.current.length - 1} onClick={() => undo(1)} aria-label="Повторить" title={isStudent&&!isBoardOwner?"Повторить своё действие · Ctrl+Y":"Повторить · Ctrl+Y"}><Icon name="redo" size={19}/></button>
        </div>}
        {presentation && (
          <div className="presentation-controls" onPointerDown={(e) => e.stopPropagation()}>
            <button disabled={!presentationFrames.length} onClick={() => stepPresentation(-1)} title="Предыдущий фрейм · ← / PageUp"><Icon name="chevron-left" size={18} /></button>
            <div className="presentation-frame-label">
              <strong>{activePresentationFrame?.text || (presentationFrames.length ? "Без названия" : "Вся доска")}</strong>
              <span>{presentationFrames.length ? `${presentationFrameIndex + 1} / ${presentationFrames.length}` : "Фреймы не созданы"}</span>
              {presentationFrames.length>0&&<div className="presentation-progress" title={`Слайд ${presentationFrameIndex+1} из ${presentationFrames.length}`}><i style={{width:`${((presentationFrameIndex+1)/presentationFrames.length)*100}%`}}/></div>}
            </div>
            <button disabled={!presentationFrames.length} onClick={() => stepPresentation(1)} title="Следующий фрейм · → / PageDown"><Icon name="chevron-right" size={18} /></button>
            <button className={presentationSlidesOpen ? "active" : ""} disabled={!presentationFrames.length} onClick={() => setPresentationSlidesOpen((value) => !value)} title="Список слайдов"><Icon name="slides" size={17}/></button>
            <div className={`presentation-timer presentation-author-only ${presentationTimerMode === "countdown" ? "countdown" : ""}`} title="Таймер · T переключает секундомер / обратный отсчёт">
              <button className="timer-mode-toggle" onClick={() => setPresentationTimerMode((mode) => mode === "elapsed" ? "countdown" : "elapsed")} title="Переключить режим таймера · T"><Icon name="timer" size={15}/></button>
              <strong>{formatPresentationTime(presentationTimerMode === "elapsed" ? presentationElapsed : presentationCountdownRemaining)}</strong>
              {presentationTimerMode === "countdown" && <label className="countdown-minutes" title="Минуты обратного отсчёта"><input type="number" min="1" max="180" value={Math.max(1, Math.round(presentationCountdownTotal / 60))} onChange={(e) => { const seconds = Math.max(60, Math.min(10800, (Number(e.target.value) || 1) * 60)); setPresentationCountdownTotal(seconds); setPresentationCountdownRemaining(seconds); }}/><span>м</span></label>}
              <button onClick={() => setPresentationTimerRunning((value) => !value)} title={presentationTimerRunning ? "Пауза · P" : "Продолжить · P"}><Icon name={presentationTimerRunning ? "pause" : "play"} size={14}/></button>
              <button onClick={() => presentationTimerMode === "elapsed" ? setPresentationElapsed(0) : setPresentationCountdownRemaining(presentationCountdownTotal)} title="Сбросить таймер"><Icon name="reset" size={14}/></button>
            </div>
            <button className={`presentation-author-only ${presentationLaser ? "active laser-active" : ""}`} onClick={() => { setPresentationLaser((value) => !value); setPresentationSpotlight(false); setPresentationLaserPos(null); }} title="Лазерная указка · L"><Icon name="laser" size={17}/></button>
            <button className={`presentation-author-only ${presentationSpotlight ? "active" : ""}`} onClick={() => { setPresentationSpotlight((value) => !value); setPresentationLaser(false); setPresentationLaserPos(null); setPresentationSpotlightPos({ x: (board.current?.clientWidth ?? 800) / 2, y: (board.current?.clientHeight ?? 600) / 2 }); }} title="Прожектор · O · [ ] меняют размер"><Icon name="spotlight" size={17}/></button>
            {presentationSpotlight && <div className="presentation-spotlight-size presentation-author-only" title="Размер прожектора · [ / ]"><button onClick={() => setPresentationSpotlightRadius((value) => Math.max(80, value - 20))}>−</button><strong>{presentationSpotlightRadius}</strong><button onClick={() => setPresentationSpotlightRadius((value) => Math.min(360, value + 20))}>+</button></div>}
            {presentationQuizzes.length > 0 && <button className={`presentation-author-only ${presentationQuizzesRevealed ? "active" : ""}`} onClick={togglePresentationQuizAnswers} title="Показать / скрыть правильные ответы текущего слайда"><Icon name="quiz" size={17}/></button>}
            {presentationFlashcards.length > 0 && <button className={`presentation-author-only ${presentationFlashcardsFlipped ? "active" : ""}`} onClick={togglePresentationFlashcards} title={presentationFlashcardsFlipped ? "Показать вопросы всех карточек" : "Показать ответы всех карточек"}><Icon name="flashcard" size={17}/></button>}
            {(presentationQuizzes.length > 0 || presentationFlashcards.length > 0 || presentationChecklists.length > 0 || presentationCovers.length > 0) && <button className="presentation-author-only" onClick={resetPresentationInteractions} title="Сбросить все интерактивные задания текущего слайда · R"><Icon name="reset" size={16}/></button>}
            <button className={`presentation-author-only ${presentationBlackout ? "active" : ""}`} onClick={() => setPresentationBlackout((value) => !value)} title="Затемнить экран · B"><Icon name="eye-off" size={17}/></button>
            {activePresentationFrame && <button className={`presentation-author-only ${presentationNotesOpen ? "active" : ""}`} onClick={() => setPresentationNotesOpen((value) => !value)} title="Заметки к текущему фрейму"><Icon name="label" size={17}/></button>}
            {activePresentationFrame && <button className="presentation-author-only" onClick={() => void exportItemsToPng("frame", activePresentationFrame.id)} title="Скачать текущий фрейм PNG"><Icon name="download" size={17}/></button>}
            <button onClick={() => void toggleFullscreen()} title="Полноэкранный режим"><Icon name="fullscreen" size={17}/></button>
            <span className="presentation-controls-separator presentation-author-only" />
            <button className="presentation-author-only" onClick={() => { setPresentation(false); setPresentationTimerRunning(false); setPresentationLaser(false); setPresentationLaserPos(null); setPresentationSpotlight(false); setPresentationSpotlightPos(null); setPresentationBlackout(false); }} title="Выйти из режима показа · Esc"><Icon name="close" size={18} /></button>
          </div>
        )}
        {presentation && presentationSlidesOpen && presentationFrames.length > 0 && (
          <aside className="presentation-slides-panel" onPointerDown={(e) => e.stopPropagation()}>
            <div className="presentation-slides-head"><strong>Слайды</strong><span>{presentationFrames.length}</span></div>
            <div className="presentation-slides-list">{presentationFrames.map((frame, indexValue) => (
              <button key={frame.id} className={indexValue === presentationFrameIndex ? "active" : ""} onClick={() => { showPresentationFrame(indexValue); setPresentationSlidesOpen(false); }}>
                <span>{indexValue + 1}</span><strong>{frame.text || "Без названия"}</strong>
              </button>
            ))}</div>
          </aside>
        )}
        {presentation && !publicPresentation && presentationNotesOpen && activePresentationFrame && (
          <div className="presentation-notes" onPointerDown={(e) => e.stopPropagation()}>
            <div><strong>Заметки · {activePresentationFrame.text || "Без названия"}</strong><button onClick={() => setPresentationNotesOpen(false)} aria-label="Скрыть заметки"><Icon name="close" size={14}/></button></div>
            <p>{activePresentationFrame.notes?.trim() || "Для этого фрейма заметки ещё не добавлены."}</p>
          </div>
        )}
        {canEdit && commandPaletteOpen && (() => {
          const commands: [string,string,()=>void,Tool?][] = [
            ["Выделение прямоугольником","Навигация",() => setTool("select"),"select"],["Петля","Инструмент",() => setTool("lasso"),"lasso"],
            ["Карандаш","Рисование",() => setTool("pen"),"pen"],["Маркер","Рисование",() => setTool("marker"),"marker"],["Ластик","Рисование",() => setTool("eraser"),"eraser"],
            ["Текст","Создание",() => setTool("text"),"text"],["Стикер","Создание",() => setTool("sticky"),"sticky"],["Фигура","Создание",() => setTool("shape"),"shape"],
            ["Связь","Создание",() => setTool("connector"),"connector"],["Фрейм","Создание",() => setTool("frame"),"frame"],["Таблица","Интерактив",() => setTool("table"),"table"],
            ["Формула","Интерактив",() => setTool("formula"),"formula"],["График","Интерактив",() => setTool("graph"),"graph"],["Чек-лист","Задание",() => setTool("checklist"),"checklist"],
            ["Мини-тест","Задание",() => setTool("quiz"),"quiz"],["Карточка вопрос–ответ","Задание",() => setTool("flashcard"),"flashcard"],["Шторка","Интерактив",() => setTool("cover"),"cover"],
            ["Фото / PDF","Материалы",() => setTool("media"),"media"],["Поиск по доске","Панель",() => setSearchOpen(true)],
            ["Слои","Панель",() => setLayersOpen(true)],["Горячие клавиши","Справка",() => setShortcutsOpen(true)],
            ["Режим показа","Презентация",() => { setPresentation(true); setPresentationFrameIndex(0); }],
          ];
          if(canSaveTemplate)commands.push(["Сохранить как шаблон","Доска",openSaveTemplate]);
          const q = commandPaletteQuery.trim().toLocaleLowerCase("ru");
          const filtered = commands.filter(([label,hint,,toolId]) => (!toolId || toolAllowedForRole(toolId)) && (!q || `${label} ${hint}`.toLocaleLowerCase("ru").includes(q)));
          const closeCommandPalette = () => { setCommandPaletteOpen(false); setCommandPaletteQuery(""); setCommandPaletteIndex(0); };
          const execute = (run: () => void) => { closeCommandPalette(); run(); };
          return <div className="command-palette-backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) { setCommandPaletteOpen(false); setCommandPaletteQuery(""); setCommandPaletteIndex(0); } }}>
            <section className="command-palette" role="dialog" aria-modal="true" aria-label="Быстрые команды">
              <div className="command-palette-search"><Icon name="search" size={18}/><input value={commandPaletteQuery} onChange={(e) => { setCommandPaletteQuery(e.target.value); setCommandPaletteIndex(0); }} placeholder="Найти инструмент или действие…" onKeyDown={(e) => {
                if (e.key === "Escape") { e.preventDefault(); setCommandPaletteOpen(false); setCommandPaletteQuery(""); setCommandPaletteIndex(0); return; }
                if (e.key === "ArrowDown" && filtered.length) { e.preventDefault(); setCommandPaletteIndex((value) => (value + 1) % filtered.length); return; }
                if (e.key === "ArrowUp" && filtered.length) { e.preventDefault(); setCommandPaletteIndex((value) => (value - 1 + filtered.length) % filtered.length); return; }
                if (e.key === "Enter" && filtered[commandPaletteIndex]) { e.preventDefault(); execute(filtered[commandPaletteIndex][2]); }
              }}/><kbd>Esc</kbd><button type="button" className="command-palette-close" title="Закрыть поиск" aria-label="Закрыть поиск инструментов" onClick={closeCommandPalette}><Icon name="close" size={18}/></button></div>
              <div className="command-palette-list">{filtered.length ? filtered.map(([label,hint,run],index) => <button key={`${label}:${hint}`} className={index === commandPaletteIndex ? "suggested" : ""} onMouseEnter={() => setCommandPaletteIndex(index)} onClick={() => execute(run)}><span><strong>{label}</strong><small>{hint}</small></span>{index === commandPaletteIndex && <kbd>Enter</kbd>}</button>) : <div className="command-palette-empty">Ничего не найдено</div>}</div>
              <div className="command-palette-footer"><span className="command-palette-desktop-hint">Ctrl K</span><span>Начните вводить название инструмента · коснитесь результата для выбора</span></div>
            </section>
          </div>;
        })()}
        {(tableRecoveryBlocked||tableRecoveryDrafts.length>0&&!tableRecoveryHidden)&&<div className="board-system-notice" role="alert" style={{bottom:68,top:"auto",zIndex:1100,animation:"none"}}>
          <span>{tableRecoveryBlocked?"Не удалось отдельно сохранить черновик таблицы. Синхронизация приостановлена. Освободите место и повторите.":initialPrepared?.tableRecoveryDrafts?.length?"Исходная локальная копия защищена; конфликтные таблицы можно скачать.":`Сохранено конфликтных черновиков таблиц: ${tableRecoveryDrafts.length}. Можно скачать свои изменения.`}</span>
          <button type="button" onClick={()=>downloadTableRecovery(tableRecoveryDrafts)} aria-label="Скачать черновики таблиц"><Icon name="download" size={15}/></button>
          {tableRecoveryBlocked?<button type="button" style={{width:"auto"}} disabled={!canEdit||!membershipCanSend()} onClick={()=>{if(!membershipCanSend())return;const pending=pendingRemote.current;if(pending)receiveRemote.current(pending)}}>Повторить</button>:<button type="button" onClick={()=>setTableRecoveryHidden(true)} aria-label="Скрыть до следующего открытия доски"><Icon name="close" size={15}/></button>}
        </div>}
        {(studyRecoveryBlocked||studyRecoveryDrafts.length>0&&!studyRecoveryHidden)&&<div className="board-system-notice" role="alert" style={{bottom:tableRecoveryBlocked||tableRecoveryDrafts.length>0&&!tableRecoveryHidden?145:68,top:"auto",zIndex:1100,animation:"none"}}>
          <span>{scalarRecoveryDrafts?
            studyRecoveryBlocked?"Не удалось отдельно сохранить черновик редактора. Синхронизация приостановлена. Освободите место и повторите.":initialPrepared?.studyRecoveryDrafts?.length?"Исходная локальная копия защищена; черновики редакторов можно скачать. Для повторной попытки откройте доску заново.":`Сохранено конфликтных черновиков редакторов: ${studyRecoveryDrafts.length}. Можно скачать свои изменения.`:
            studyRecoveryBlocked?"Не удалось отдельно сохранить черновик задания. Синхронизация приостановлена. Освободите место и повторите.":initialPrepared?.studyRecoveryDrafts?.length?"Исходная локальная копия защищена; конфликтные задания можно скачать.":`Сохранено конфликтных черновиков заданий: ${studyRecoveryDrafts.length}. Можно скачать свои изменения.`}</span>
          <button type="button" onClick={()=>downloadStudyRecovery(studyRecoveryDrafts)} aria-label={scalarRecoveryDrafts?"Скачать черновики редакторов":"Скачать черновики заданий"}><Icon name="download" size={15}/></button>
          {studyRecoveryBlocked?<button type="button" style={{width:"auto"}} disabled={!canEdit||!membershipCanSend()} onClick={()=>{if(!membershipCanSend())return;const pending=pendingRemote.current;if(pending)receiveRemote.current(pending)}}>Повторить</button>:<button type="button" onClick={()=>setStudyRecoveryHidden(true)} aria-label={scalarRecoveryDrafts?"Скрыть черновики редакторов до следующего открытия":"Скрыть черновики заданий до следующего открытия"}><Icon name="close" size={15}/></button>}
        </div>}
        {membershipRecovering&&membershipVolatileDraft!==null&&!membershipWrite.current.archived&&
          <div className="board-system-notice" role="alert" style={{bottom:tableRecoveryBlocked||tableRecoveryDrafts.length>0&&!tableRecoveryHidden||studyRecoveryBlocked||studyRecoveryDrafts.length>0&&!studyRecoveryHidden?225:68,top:"auto",zIndex:1100,animation:"none"}}>
            <span>{permissionDraftExitNotice}</span>
          </div>}
        {notice.message && (
          <div key={notice.sequence} className="board-system-notice" role="status" style={notice.durationMs?{animationDelay:Math.max(0,notice.durationMs-240)+"ms"}:undefined}>
            <span>{notice.message}</span>
            <button
              aria-label="Закрыть уведомление"
              onClick={() => setNotice("")}
            >
              <Icon name="close" size={15} />
            </button>
          </div>
        )}
        {shortcutsOpen && (
          <aside className="shortcuts-panel" aria-label="Горячие клавиши">
            <div className="panel-heading">
              <div><strong>Горячие клавиши</strong><span>Работают по физическим клавишам и не зависят от раскладки</span></div>
              <button onClick={() => setShortcutsOpen(false)} aria-label="Закрыть подсказку"><Icon name="close" size={17}/></button>
            </div>
            <div className="shortcuts-grid">
              <section><strong>Инструменты</strong>
                {[["V / М","Выделение"],["H / Р","Рука"],["Q / Й","Петля"],["P / З","Карандаш"],["M / Ь","Маркер"],["E / У","Ластик"],["C / С","Связь"],["F / А","Фрейм"],["T / Е","Текст"],["S / Ы","Стикер"],["R / К","Фигуры"],["B / И","Таблица"],["X / Ч","Формула"],["K / Л","Чек-лист"],["G / П","Мини-тест"],["J / О","Карточка вопрос–ответ"],["U / Г","Шторка / открыть ответ"],["I / Ш","Фото / PDF"]].map(([key,label]) => <div key={key}><kbd>{key}</kbd><span>{label}</span></div>)}
              </section>
              <section><strong>Редактирование</strong>
                {[["Ctrl+Z","Отменить"],["Ctrl+Y","Повторить"],["Ctrl+C / V","Копировать / вставить"],["Ctrl+D","Дублировать"],["Ctrl+G","Сгруппировать"],["Ctrl+Shift+G","Разгруппировать"],["Delete","Удалить"],["Enter / F2","Редактировать"],["Alt+← / →","Повернуть на 90°"],["Shift+стрелки","Сдвиг на 10 px"],["Ctrl+F","Поиск"],["Ctrl+K","Быстрые команды"],["Ctrl+Shift+E","Экспорт PNG"]].map(([key,label]) => <div key={key}><kbd>{key}</kbd><span>{label}</span></div>)}
              </section>
              <section><strong>Режим показа</strong>
                {[["← / →","Предыдущий / следующий слайд"],["Home / End","Первый / последний"],["L","Лазер"],["O","Прожектор"],["[ / ]","Размер прожектора"],["P","Пауза таймера"],["T","Секундомер / отсчёт"],["B","Затемнить экран"],["R","Сбросить задания слайда"],["Esc","Выйти из показа"],["F1","Эта памятка"]].map(([key,label]) => <div key={key}><kbd>{key}</kbd><span>{label}</span></div>)}
              </section>
            </div>
          </aside>
        )}
        {templatesOpen && canSaveTemplate && (
          <aside className="templates-panel" aria-label="Сохранить как шаблон">
            <div className="panel-heading">
              <div><strong>Сохранить как шаблон</strong><span>Создайте свою заготовку для будущих досок</span></div>
              <button disabled={templateBusy} onClick={() => setTemplatesOpen(false)} aria-label="Закрыть"><Icon name="close" size={17}/></button>
            </div>
            <form className="personal-template-form" onSubmit={e=>{e.preventDefault();void saveTemplate()}}>
              <label>Название<input required maxLength={120} value={templateTitle} onChange={e=>setTemplateTitle(e.target.value)} disabled={templateBusy}/></label>
              <label>Категория (необязательно)<input maxLength={80} value={templateCategory} onChange={e=>setTemplateCategory(e.target.value)} disabled={templateBusy}/></label>
              <label>Описание (необязательно)<textarea maxLength={500} rows={3} value={templateDescription} onChange={e=>setTemplateDescription(e.target.value)} disabled={templateBusy}/></label>
              {templateError&&<div role="alert">{templateError}</div>}
              <button type="submit" className="students-primary" disabled={templateBusy||!templateTitle.trim()}>{templateBusy?"Сохранение…":"Сохранить шаблон"}</button>
            </form>
          </aside>
        )}
        {searchOpen && (
          <aside className="search-panel" aria-label="Поиск по доске">
            <div className="search-panel-header">
              <div>
                <strong>Поиск</strong>
                <span>{searchQuery.trim() ? `${searchResults.length} найдено` : "Текст, вопросы, карточки, комментарии, таблицы, формулы, чек-листы, фреймы и файлы"}</span>
              </div>
              <button onClick={() => setSearchOpen(false)} aria-label="Закрыть поиск"><Icon name="close" size={17} /></button>
            </div>
            <input
              className="board-search-input"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => { if (e.code === "Escape") { e.stopPropagation(); setSearchOpen(false); } }}
              placeholder="Найти на доске…"

            />
            <div className="search-results">
              {searchQuery.trim() && searchResults.map((item) => (
                <button key={item.id} className="search-result" onClick={() => focusItem(item)}>
                  <span className={`search-kind search-kind-${item.kind}`}><Icon name={itemIconName(item)} size={16} /></span>
                  <span><strong>{itemLabel(item)}</strong><small>{item.name && item.text ? item.name : itemKindLabel(item)}</small></span>
                </button>
              ))}
              {searchQuery.trim() && !searchResults.length && <div className="search-empty">Ничего не найдено</div>}
              {!searchQuery.trim() && <div className="search-empty">Начните вводить слово или название файла</div>}
            </div>
          </aside>
        )}
        {layersOpen && (
          <aside className="layers-panel" aria-label="Слои и объекты">
            <div className="layers-panel-header">
              <div>
                <strong>Слои</strong>
                <span>{visibleObjects.length} видно · {objectCount} всего</span>
              </div>
              <button onClick={() => setLayersOpen(false)} aria-label="Закрыть слои"><Icon name="close" size={17} /></button>
            </div>
            <div className="layers-list">
              {drawingCount>80 && <div className="layers-empty">Рисунки: {drawingCount} штрихов. В списке показаны последние 80; остальные можно выделить петлёй или нажатием на штрих.</div>}
              {layerRows.map((item) => {
                const family = item.groupId ? items.filter((candidate) => candidate.groupId === item.groupId) : [item];
                const isSelected = family.every((candidate) => selected.includes(candidate.id));
                const familyHidden = family.every((candidate) => candidate.hidden);
                return (
                  <div key={item.groupId ?? item.id} className={`layer-row ${isSelected ? "selected" : ""} ${familyHidden ? "hidden" : ""}`}>
                    <button
                      className="layer-main"
                      onClick={() => {
                        finishEdit();
                        setTool("select");
                        setSelected(family.map((candidate) => candidate.id));
                      }}
                      title={itemLabel(item)}
                    >
                      <span className="layer-index">{items.indexOf(item) + 1}</span>
                      <span className={`layer-kind layer-kind-${item.kind}`}><Icon name={itemIconName(item)} size={14} /></span>
                      <span className="layer-name">{itemLabel(item)}</span>
                      {item.groupId && <span className="layer-group">G</span>}
                    </button>
                    <button
                      className={`layer-visibility ${familyHidden ? "inactive" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        const ids = new Set(family.map((candidate) => candidate.id));
                        const shouldHide = family.some((candidate) => !candidate.hidden);
                        commit(itemsRef.current.map((candidate) => ids.has(candidate.id) ? { ...candidate, hidden: shouldHide } : candidate));
                        if (shouldHide) setSelected((current) => current.filter((id) => !ids.has(id)));
                      }}
                      title={familyHidden ? "Показать" : "Скрыть"}
                      aria-label={familyHidden ? "Показать объект" : "Скрыть объект"}
                    >
                      <Icon name={familyHidden ? "eye-off" : "eye"} size={15} />
                    </button>
                    {canChangeObjectLocks&&family.some(isLockableBoardItem)&&<button
                      className={`layer-lock ${item.locked ? "active" : ""}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        if(!canChangeObjectLocks)return;
                        const ids = new Set(family.map((candidate) => candidate.id));
                        const shouldLock = family.some((candidate) => isLockableBoardItem(candidate)&&!candidate.locked);

                        commit(itemsRef.current.map((candidate) => ids.has(candidate.id)&&isLockableBoardItem(candidate) ? { ...candidate, locked: shouldLock } : candidate));
                      }}
                      title={item.locked ? "Разблокировать" : "Заблокировать"}
                      aria-label={item.locked ? "Разблокировать объект" : "Заблокировать объект"}
                    >
                      <Icon name={item.locked ? "lock" : "unlock"} size={15} />
                    </button>}
                  </div>
                );
              })}
              {!objectCount && <div className="layers-empty">На доске пока нет объектов</div>}
            </div>
          </aside>
        )}
        {frameNotesEditorId && (
          <div className="notes-editor-backdrop" onPointerDown={() => { setFrameNotesEditorId(null); setFrameNotesDraft(""); }}>
            <div className="notes-editor-modal" role="dialog" aria-modal="false" aria-label="Заметки к фрейму" onPointerDown={(e) => e.stopPropagation()}>
              <div className="notes-editor-header">
                <div><strong>Заметки к фрейму</strong><span>Видны только вам при подготовке и во время показа</span></div>
                <button onClick={() => { setFrameNotesEditorId(null); setFrameNotesDraft(""); }} aria-label="Закрыть"><Icon name="close" size={17}/></button>
              </div>
              {scalarModalError?.id===frameNotesEditorId&&<p role="alert" style={{padding:8,background:"#fff0d6",color:"#562b00"}}>{scalarModalError.message}</p>}
              <textarea value={frameNotesDraft} onChange={(e) => setFrameNotesDraft(e.target.value)} placeholder="Подсказки, вопросы аудитории, тайминг, важные акценты…" />
              <div className="notes-editor-footer"><span>{frameNotesDraft.length} / 20000</span><div><button className="secondary" onClick={() => { setFrameNotesEditorId(null); setFrameNotesDraft(""); }}>Отмена</button><button className="primary" onClick={saveFrameNotes}><Icon name="check" size={15}/> Сохранить</button></div></div>
            </div>
          </div>
        )}

        {fractionEditorId && (pendingMathItem?.id===fractionEditorId||items.some(item=>item.id===fractionEditorId && item.kind==="fraction")) && createPortal(
          <LektrusFractionEditor
            key={fractionEditorId}
            item={pendingMathItem?.id===fractionEditorId?pendingMathItem:items.find(item=>item.id===fractionEditorId)!}
            onCancel={()=>{setFractionEditorId(null);setPendingMathItem(null)}}
            onClose={draft=>{

              if(pendingMathItem?.id===fractionEditorId){setFractionEditorId(null);setPendingMathItem(null);return;}
              const origin=detachedEditorOrigin.current;
              if(origin?.base.id===fractionEditorId)saveDetachedEditor(origin.base,{...origin.base,text:draft.title.slice(0,100),fractionMode:draft.mode,fractionNumerator:draft.numerator,fractionDenominator:draft.denominator},false,["text","fractionMode","fractionNumerator","fractionDenominator"]);
              setFractionEditorId(null);
            }}
            onSave={draft=>{
              const origin=detachedEditorOrigin.current;

              if(origin?.base.id===fractionEditorId)saveDetachedEditor(origin.base,{...origin.base,text:draft.title.slice(0,100),fractionMode:draft.mode,fractionNumerator:draft.numerator,fractionDenominator:draft.denominator},true,["text","fractionMode","fractionNumerator","fractionDenominator"]);
              setFractionEditorId(null);setPendingMathItem(null);
            }}
          />,document.body)}
        <Suspense fallback={<div className="board-server-overlay" role="status"><div className="board-server-card"><strong>Открываем предметный инструмент…</strong><span>Загружаем только необходимые модели.</span></div></div>}>
        {atomEditorItem&&<LektrusAtomEditor key={atomEditorItem.id} item={atomEditorItem}
          onCancel={()=>{setAtomEditorItem(null)}}
          onClose={next=>{

            if(detachedEditorOrigin.current?.existing&&saveDetachedEditor(atomEditorItem,next,false,["text","scienceAtomModel","graphFigureId","graphPurpose","graphAxisMode","graphPoints","graphSegments","graphCircles","graphGrid"]))setNotice("Модель атома сохранена");
            setAtomEditorItem(null);
          }}
          onSave={next=>{

            if(saveDetachedEditor(atomEditorItem,next,true,["text","scienceAtomModel","graphFigureId","graphPurpose","graphAxisMode","graphPoints","graphSegments","graphCircles","graphGrid"]))setNotice("Модель атома сохранена");
            setAtomEditorItem(null);
          }}/>}
        {periodicEditorItem&&<LektrusPeriodicTableEditor key={periodicEditorItem.id}
          item={periodicEditorItem}
          assistantStage={subjectAssistantEnabled()?()=>subjectAssistantStage(periodicEditorItem):undefined}
          onCancel={()=>{setPeriodicEditorItem(null)}}
          onClose={next=>{

            if(detachedEditorOrigin.current?.existing&&!saveDetachedEditor(periodicEditorItem,next,false,["text","sciencePeriodicHighlights","sciencePeriodicLayout","sciencePeriodicShowNames"]))return;
            setPeriodicEditorItem(null);
          }}
          onSave={next=>{

            if(!saveDetachedEditor(periodicEditorItem,next,true,["text","sciencePeriodicHighlights","sciencePeriodicLayout","sciencePeriodicShowNames"]))return;
            setNotice("Периодическая таблица проверена локально");
            setPeriodicEditorItem(null);
          }}/>}
        {circuitEditorItem&&<LektrusCircuitEditor key={circuitEditorItem.id}
          shared={getCurrentItemIndex(items).has(circuitEditorItem.id)}
          item={remoteLiveItems[circuitEditorItem.id]??getCurrentItemIndex(items).get(circuitEditorItem.id)??circuitEditorItem}
          onLiveChange={(before,next)=>livePhysicalEditorUpdate(circuitEditorItem.id,"scienceCircuit",before,next)}
          onCancel={()=>{setCircuitEditorItem(null)}}
          onClose={next=>{finalizePhysicalEditor(next,false);setCircuitEditorItem(null);}}
          onSave={next=>{finalizePhysicalEditor(next,true);setCircuitEditorItem(null);
            setNotice("Электрическая схема синхронизирована")}}/>}
        {schoolEditorItem&&<LektrusSchoolDiagramEditor key={schoolEditorItem.id}
          item={remoteLiveItems[schoolEditorItem.id]??items.find(item=>item.id===schoolEditorItem.id)??schoolEditorItem}
          userId={authUser.id} studentMode={isStudent&&schoolEditorItem.graphFigureId==="contour-atlas"}
          existing={detachedEditorOrigin.current?.base.id===schoolEditorItem.id&&detachedEditorOrigin.current.existing}
          assistantStage={subjectAssistantEnabled()&&["history-atlas","maps-atlas"].includes(schoolEditorItem.graphFigureId??"")?()=>subjectAssistantStage(schoolEditorItem):undefined}
          onCancel={()=>setSchoolEditorItem(null)}
          onLiveChange={(before,next)=>{
            const latest=itemsRef.current.find(item=>item.id===schoolEditorItem.id);
            if(!canEdit||!latest||latest.graphFigureId!=="contour-atlas"||
              latest.schoolDiagram?.kind!=="atlas"||next.kind!=="atlas"||before.kind!=="atlas")return;
            // Locking a contour worksheet protects placement, not its answer.
            // Recheck edit permission and validate against the CURRENT source;
            // a stale editor or realtime preview must not bypass the normal
            // pupil response policy or send a malformed map to another client.
            const submitted=isStudent?restrictStudentDiagramChange(before,next,latest.graphFigureId):next;
            if(!submitted||submitted.kind!=="atlas")return;
            const merged=mergeEditedValue(before,submitted,latest.schoolDiagram);
            const allowed=isStudent?restrictStudentDiagramChange(latest.schoolDiagram,merged,latest.graphFigureId):merged;
            if(!allowed||allowed.kind!=="atlas"||!isSchoolDiagram(allowed))return;
            const updated={...latest,schoolDiagram:allowed,text:allowed.title};
            if(JSON.stringify(updated)===JSON.stringify(latest))return;
            if(!pendingEditorBases.current.has(latest.id))pendingEditorBases.current.set(latest.id,latest);
            commit(itemsRef.current.map(item=>item.id===latest.id?updated:item) ,{publishLiveEdits:false});
            workChannel.current?.publishEdit(latest.id,editorDiff(latest,updated));
          }}
          onSave={next=>{
            if(!subjectAssistantSaveAllowed(schoolEditorItem))return;
            // Students may complete maps, but cannot change the teacher's
            // assignment, territory, base layers or permitted instruments.
            const saved=itemsRef.current.find(i=>i.id===next.id);
            const studentContour=isStudent&&saved?.graphFigureId==="contour-atlas"&&
              saved.schoolDiagram?.kind==="atlas"&&next.schoolDiagram?.kind==="atlas";
            const updated=studentContour&&saved?.schoolDiagram?.kind==="atlas"&&next.schoolDiagram?.kind==="atlas"?
              {...saved,schoolDiagram:{...saved.schoolDiagram,
                contourMarks:next.schoolDiagram.contourMarks,contourStrokes:next.schoolDiagram.contourStrokes,
                contourLegend:next.schoolDiagram.contourLegend,paintedCountries:next.schoolDiagram.paintedCountries}}:next;
            let merged=detachedEditorResult(schoolEditorItem,updated,true,["text","schoolDiagram"]);
            if(merged?.schoolDiagram?.kind==="sentence-builder"&&saved?.schoolDiagram?.kind==="sentence-builder"&&
               JSON.stringify(merged.schoolDiagram.parts)!==JSON.stringify(saved.schoolDiagram.parts)){
              merged={...merged,schoolDiagram:{...merged.schoolDiagram,answerOrder:undefined,answerChecked:undefined}};
            }
            if(merged?.schoolDiagram?.kind==="geo-training"&&saved?.schoolDiagram?.kind==="geo-training"){
              const a=merged.schoolDiagram,b=saved.schoolDiagram;
              if(a.exercise!==b.exercise||a.relation!==b.relation||a.reverse!==b.reverse||JSON.stringify(a.countryCodes)!==JSON.stringify(b.countryCodes))
                merged={...merged,schoolDiagram:{...a,practice:undefined}};
            }
            if(merged){
              const fitted=fitLanguageFlashcardItem(fitGeoMatchingItem(merged),saved);
              const current=itemsRef.current;
              const expected=stampNewBoardItemAuthors(current,[fitted],authUser.id)[0];
              if(!commit(saved?current.map(i=>i.id===next.id?expected:i):[...current,expected])&&JSON.stringify(saved)!==JSON.stringify(expected))return;
              if(!acceptedLegacyEditorDraft(itemsRef.current.find(i=>i.id===next.id),expected)){setNotice("Изменения не подтверждены локально.");return;}
              setNotice("Учебная схема проверена локально");
            }else setNotice("Учебная схема удалена или заблокирована другим участником");
            setSchoolEditorItem(null);
          }}/>}
        {subjectBoardSolution&&(()=>{
          const source=remoteLiveItems[subjectBoardSolution.boardId]??items.find(value=>value.id===subjectBoardSolution.boardId);
          const entry=source?.subjectBoardEntries?.find(value=>value.id===subjectBoardSolution.entryId);
          if(!source||!entry||!entryBelongsToSubject(boardTone(source),entry))return null;
          return <LektrusSubjectBoardSolutionEditor key={entry.id} tone={boardTone(source)} value={entry.workedSolution}
            initialGiven={entry.details?.given??entry.details?.expression??entry.details?.reaction??""}
            initialFind={entry.details?.find??""}
            onChange={value=>patchSubjectBoardEntry(source.id,entry.id,{workedSolution:value},false,entry)}
            onClose={()=>setSubjectBoardSolution(null)}/>;
        })()}
        {subjectBoardEditor&&(()=>{
          const boardItem=remoteLiveItems[subjectBoardEditor.boardId]??
            items.find(value=>value.id===subjectBoardEditor.boardId);
          const entry=boardItem?.subjectBoardEntries?.find(value=>value.id===subjectBoardEditor.entryId);
          if(!boardItem||!entry||!entryBelongsToSubject(boardTone(boardItem),entry)||
            entry.kind!==subjectBoardEditor.mode||
            (subjectBoardEditor.mode==="equation"&&boardTone(boardItem)!=="chemistry"))return null;
          if(subjectBoardEditor.mode==="equation"){
            const steps=entry.steps?.length?entry.steps:[{expression:"",conditions:""}];
            return <LektrusChemicalEquationEditor key={entry.id} canTeach={roleCapabilities.canUseTeacherTools}
              item={{...boardItem,graphFigureId:"chem-formula-free",graphExpression:steps[0].expression,
                scienceReactionConditions:steps[0].conditions,scienceReactionSteps:steps,
                scienceReactionDomain:entry.domain??"inorganic"}}
              onChange={next=>patchSubjectBoardEntry(boardItem.id,entry.id,{
                steps:next.scienceReactionSteps??[],domain:next.scienceReactionDomain??"inorganic"
              },true,entry)} onSave={closeSubjectBoardEntry} onCancel={closeSubjectBoardEntry}/>;
          }
          return <LektrusSubjectBoardTaskEditor key={entry.id} tone={boardTone(boardItem)} entry={entry}
            onChange={next=>patchSubjectBoardEntry(boardItem.id,entry.id,next,true,entry)}
            onDelete={()=>{removeSubjectBoardEntry(boardItem.id,entry.id);setSubjectBoardEditor(null)}}
            onClose={closeSubjectBoardEntry}/>;
        })()}
        {scienceEditorItem&&<>{scienceEditorItem.scienceMechanics?
          <LektrusMechanicsEditor key={scienceEditorItem.id} shared={getCurrentItemIndex(items).has(scienceEditorItem.id)} item={remoteLiveItems[scienceEditorItem.id]??getCurrentItemIndex(items).get(scienceEditorItem.id)??scienceEditorItem}
            onLiveChange={(before,next)=>livePhysicalEditorUpdate(scienceEditorItem.id,"scienceMechanics",before,next)}
            assistantApply={subjectAssistantEnabled()?(before,next)=>subjectPhysicalAssistant(scienceEditorItem,"scienceMechanics",before,next):undefined}
            onCancel={()=>{setScienceEditorItem(null)}}
            onClose={next=>{if(finalizePhysicalEditor(next,false))setScienceEditorItem(null)}}
            onSave={next=>{if(!finalizePhysicalEditor(next,true))return;setScienceEditorItem(null);setNotice("Схема проверена локально")}}/>:
        (scienceEditorItem.scienceOptics||["physics-optics","physics-refraction","physics-lens","physics-diverging-lens","physics-plane-mirror","physics-total-reflection","physics-prism"].includes(scienceEditorItem.graphFigureId??""))?
          <LektrusOpticsEditor key={scienceEditorItem.id} shared={getCurrentItemIndex(items).has(scienceEditorItem.id)} item={remoteLiveItems[scienceEditorItem.id]??getCurrentItemIndex(items).get(scienceEditorItem.id)??scienceEditorItem}
            onLiveChange={(before,next)=>livePhysicalEditorUpdate(scienceEditorItem.id,"scienceOptics",before,next)}
            assistantApply={subjectAssistantEnabled()?(before,next)=>subjectPhysicalAssistant(scienceEditorItem,"scienceOptics",before,next):undefined}
            onCancel={()=>{setScienceEditorItem(null)}}
            onClose={next=>{if(finalizePhysicalEditor(next,false))setScienceEditorItem(null)}}
            onSave={next=>{if(!finalizePhysicalEditor(next,true))return;setScienceEditorItem(null);setNotice("Схема проверена локально")}}/>:
          ["physics-motion","physics-speed","physics-accelerated-speed","physics-acceleration","physics-braking","physics-rest"].includes(scienceEditorItem.graphFigureId??"")?
          <LektrusPhysicsGraphEditor key={scienceEditorItem.id}
            shared={getCurrentItemIndex(items).has(scienceEditorItem.id)}
            definitionLocked={getCurrentItemIndex(items).has(scienceEditorItem.id)&&
              !canEditMathDefinition(getCurrentItemIndex(items).get(scienceEditorItem.id),authUser.id,isStudent,isBoardOwner)}
            item={remoteLiveItems[scienceEditorItem.id]??getCurrentItemIndex(items).get(scienceEditorItem.id)??scienceEditorItem}
            onLiveChange={(before,next)=>liveMotionGraphUpdate(scienceEditorItem.id,before,next)}
            onCancel={()=>{setScienceEditorItem(null)}}
            onClose={next=>{finalizePhysicalEditor(next,false);setScienceEditorItem(null)}}
            onSave={next=>{finalizePhysicalEditor(next,true);setScienceEditorItem(null);setNotice("Физический график синхронизирован")}}/>:
          <Suspense fallback={<div className="board-server-overlay" role="status"><div className="board-server-card"><strong>Открываем предметный инструмент…</strong><span>Загружаем только необходимые модели.</span></div></div>}><LektrusScienceEditor key={scienceEditorItem.id}
          canTeach={roleCapabilities.canUseTeacherTools}
          item={scienceEditorItem.graphFigureId?.startsWith("chem-organic-")||
            scienceEditorItem.graphFigureId?.startsWith("chem-formula-")||
            scienceEditorItem.graphFigureId==="chem-experiment-free"?
            (remoteLiveItems[scienceEditorItem.id]??getCurrentItemIndex(items).get(scienceEditorItem.id)??scienceEditorItem):
            scienceEditorItem}
          shared={getCurrentItemIndex(items).has(scienceEditorItem.id)}
          onOrganicLiveChange={(before,next)=>liveOrganicEditorUpdate(before,next)}
          onFormulaLiveChange={(before,next)=>liveChemicalEquationUpdate(before,next)}
          onExperimentLiveChange={liveChemistryBenchUpdate}
          subject={scienceEditorItem.graphFigureId?.startsWith("chem-")?"chem":"physics"}
          onCancel={()=>(scienceEditorItem.graphFigureId?.startsWith("chem-formula-"))?
            closeChemicalEquationEditor(false):setScienceEditorItem(null)}
          onClose={next=>{

            if(next.graphFigureId?.startsWith("chem-formula-")){closeChemicalEquationEditor(false);return;}
            if(itemsRef.current.some(i=>i.id===next.id)){
              if(next.graphFigureId?.startsWith("chem-organic-")||
                 next.graphFigureId==="chem-experiment-free")
                finalizePhysicalEditor(next,false);
              else{
                if(saveDetachedEditor(scienceEditorItem,next,false,scienceEditorFields(scienceEditorItem,next)))setNotice("Изменения схемы сохранены");
              }
            }
            setScienceEditorItem(null);
          }}
          onSave={next=>{

            if(next.graphFigureId?.startsWith("chem-formula-")){closeChemicalEquationEditor(true);return;}
            if(next.graphFigureId?.startsWith("chem-organic-")||
               next.graphFigureId==="chem-experiment-free"){
              finalizePhysicalEditor(next,true);
              setNotice("Органическая структура синхронизирована");
            }else{
              if(saveDetachedEditor(scienceEditorItem,next,true,scienceEditorFields(scienceEditorItem,next)))setNotice("Предметная схема сохранена");
            }
            setScienceEditorItem(null);
          }}/></Suspense>}</>}
        </Suspense>
        {chartEditorItem&&createPortal(<LektrusDataChartEditor key={chartEditorItem.id+":"+chartEditorEpoch}
          item={chartEditorItem} onClose={()=>{{setChartConflict(null);setChartEditorItem(null)}}}
          conflict={chartConflict?.id===chartEditorItem.id?{message:chartConflict.message,
            downloadPrevious:()=>downloadStudyRecovery([chartConflict.draft]),
            download:next=>{
              const origin=detachedEditorOrigin.current,latest=itemsRef.current.find(item=>item.id===chartEditorItem.id);
              const current=origin?.base.id===chartEditorItem.id?captureChartRecoveryDraft(origin.base,next,latest):null;
              const draft=current??chartConflict.draft;
              if(current){
                const archived=rememberStudyConflicts([current]);
                setChartConflict({id:chartEditorItem.id,draft:current,archived,message:archived?
                  "Последний вариант черновика сохранён. Серверная диаграмма не изменена.":
                  "Не удалось сохранить черновик в браузере. Скачайте его; редактор останется открыт."});
              }
              downloadStudyRecovery([draft]);
            },
            reload:chartConflict.archived?next=>{
              if(!membershipCanSend())return;
              const origin=detachedEditorOrigin.current,latest=itemsRef.current.find(item=>item.id===chartEditorItem.id);
              if(!origin?.existing||origin.base.id!==chartEditorItem.id)return;
              const current=captureChartRecoveryDraft(origin.base,next,latest);
              if(current&&!rememberStudyConflicts([current])){
                setChartConflict({id:chartEditorItem.id,draft:current,archived:false,message:"Не удалось отдельно сохранить новый вариант. Скачайте его перед выходом."});return;
              }
              setChartConflict(null);
              if(latest?.graphFigureId==="lektrus-chart"&&!latest.locked){setChartEditorItem(markDetachedEditor(latest));setChartEditorEpoch(n=>n+1);}
              else setChartEditorItem(null);
            }:undefined}:undefined}
          onSave={next=>{

            if(!membershipCanSend()||!canEditChecklist)return;
            const origin=detachedEditorOrigin.current;
            if(origin?.base.id===chartEditorItem.id&&origin.existing){
              const latest=itemsRef.current.find(item=>item.id===chartEditorItem.id),conflict=studyEditorConflict(origin.base,next,latest);
              if(conflict){
                const archived=rememberStudyConflicts([conflict]);
                setChartConflict({id:chartEditorItem.id,draft:conflict,archived,message:archived?
                  "Диаграмма изменена другим участником. Его версия сохранена, ваш черновик доступен для скачивания.":
                  "Диаграмма изменилась. Черновик оставлен открытым: скачайте его перед выходом."});
                return;
              }
            }
            setChartConflict(null);
            if(saveDetachedEditor(chartEditorItem,next,true,["text","chartStyle","chartEntries"])){
              setSelected([next.id]);setTool("select");setNotice("Диаграмма сохранена");
            }
            setChartEditorItem(null);
          }}/>,document.body)}
        {graphEditorId && graphDraft && createPortal(
          <LektrusGraphEditor
            draft={graphDraft} userId={authUser.id} mode={graphDraft.purpose==="geometry"?"geometry":"coordinates"}
            collaborative={getCurrentItemIndex(items).has(graphEditorId)}
            definitionLocked={graphDraft.purpose==="function"&&!!getCurrentItemIndex(items).get(graphEditorId)&&
              !canEditMathDefinition(getCurrentItemIndex(items).get(graphEditorId),authUser.id,isStudent,isBoardOwner)}
            assistantRevision={graphAssistantRevision}
            assistant={canEdit&&!isStudent&&roleCapabilities.canUseTeacherTools&&!demoMode&&supportsGraphAssistant(graphDraft)
              ?<BoardNativeDraftAssistant key={graphEditorId} kind="graph" live help={graphAssistantHelp} apply={graphAssistantCommand}/>:null}
            onChange={changeLiveGraphDraft} onCancel={closeGraphEditor} onSave={saveGraphEditor} onClose={closeGraphEditor}
            preview={<GraphView item={{
              id:"preview",kind:"graph",x:0,y:0,width:graphDraft.boardWidth??600,height:graphDraft.boardHeight??360,text:graphDraft.title,
              graphPurpose:graphDraft.purpose,graphAxisMode:graphDraft.axisMode,graphFigureId:graphDraft.figureId,graphRotationX:graphDraft.rotationX,graphRotationY:graphDraft.rotationY,graphParallelMarks:graphDraft.parallelMarks,graphIntervalStartClosed:graphDraft.intervalStartClosed,graphIntervalEndClosed:graphDraft.intervalEndClosed,
              graphType:graphDraft.type,graphExpression:graphDraft.expression,
              graphShowCurve:graphDraft.showCurve,graphConnectPoints:graphDraft.connectPoints,
              graphXMin:graphDraft.xMin,graphXMax:graphDraft.xMax,
              graphYMin:graphDraft.yMin,graphYMax:graphDraft.yMax,
              graphGrid:graphDraft.grid,graphPoints:graphDraft.points,graphConstraints:graphDraft.constraints,graphMagneticSnap:graphDraft.magneticSnap,graphFreePathStart:graphDraft.freePathStart,
              graphShowLabels:graphDraft.showLabels,graphSnap:graphDraft.snap,
              graphAxisLabels:graphDraft.axisLabels,graphAxisLabelScale:graphDraft.axisLabelScale,graphAxisLabelStep:graphDraft.axisLabelStep,graphGridStep:graphDraft.gridStep,
              graphProjections:graphDraft.projections,graphSegments:graphDraft.segments,
              graphAngles:graphDraft.angles,graphCircles:graphDraft.circles,
              graphPolygons:graphDraft.polygons,graphMidpoints:graphDraft.midpoints,graphTriangleLines:graphDraft.triangleLines,graphTriangleVertex:graphDraft.triangleVertex,graphShowArea:false,graphGivenSides:graphDraft.givenSides,graphGivenAngles:graphDraft.givenAngles,graphTriangleInputMode:graphDraft.triangleInputMode
            }}
            onGridChange={enabled=>changeLiveGraphDraft(current=>current?{...current,grid:enabled}:current)}
            onSnapChange={enabled=>changeLiveGraphDraft(current=>current?{...current,snap:enabled}:current)}
            onRotate={(rotationX,rotationY)=>changeLiveGraphDraft(current=>current?{...current,rotationX,rotationY}:current)}
            onRayChange={(x,y)=>changeLiveGraphDraft(current=>current&&current.figureId==="ray"&&current.points[1]?
              {...current,points:current.points.map((point,i)=>i===1?{...point,x,y}:point)}:current)}
            onPointMove={(i,x,y)=>changeLiveGraphDraft(current=>{
              if(!current||current.purpose==="unit-circle"&&i<5)return current;
              const trig=current.purpose==="unit-circle"&&i===5;
              const angle=Math.atan2(y,x),xx=trig?Number(Math.cos(angle).toFixed(6)):x,yy=trig?Number(Math.sin(angle).toFixed(6)):current.purpose==="number-line"?0:y;
              const updated=current.purpose==="geometry"?
                moveGeometryVertex(current,i,xx,yy):{...current,points:current.points.map((p,j)=>j===i?{...p,x:xx,y:yy,label:trig?formatPiRadians(angle):p.label}:p)};
              return updated;
            })}
            onAddPoint={(x,y)=>changeLiveGraphDraft(current=>{
              if(!current||current.purpose==="unit-circle"||current.figureId==="ray"||isSolidFigure(current.figureId)||current.points.length>=40)return current;
              if(current.figureId==="free")return appendFreeSketchPoint(current,x,y);
              return {...current,points:[...current.points,{x,y:current.purpose==="number-line"?0:y,label:current.purpose==="geometry"?nextGeometryPointLabel(current.points):""}]};
            })}
            onCloseFreePolygon={()=>changeLiveGraphDraft(current=>current?closeFreeSketch(current):current)}
            onRemovePoint={i=>changeLiveGraphDraft(current=>current&&current.figureId!=="ray"&&!isSolidFigure(current.figureId)&&!(current.purpose==="unit-circle"&&i<=5)?removeGraphPoint(current,i):current)}
            />}
          />,document.body)}
        {formulaEditorId && formulaDraft && createPortal(
          <div
            className="formula-editor-backdrop lektrus-formula-window"
            ref={formulaWindow} data-touch-viewport={touchEditorViewport?"true":undefined}
            style={subjectEditorStyle("mathematics")} onPointerDown={(event) => { if(event.target===event.currentTarget&&!(touchEditorViewport&&dismissEditorBackdropInput(event.target)))closeFormulaEditor(); }}
            onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeFormulaEditor(); }
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); saveFormulaEditor(); }
            }}
          >
            <div className="formula-editor-modal" role="dialog" aria-modal="true" aria-label="Редактор формулы" onPointerDown={(e) => e.stopPropagation()}>
              <div className="formula-editor-header">
                <div>
                  <strong>Редактор формулы</strong>
                  <span>Дроби, корни, индексы, греческие буквы и математические символы</span>
                </div>
                <button onClick={() => closeFormulaEditor()} aria-label="Закрыть"><Icon name="close" size={17}/></button>
              </div>

              {scalarModalError?.id===formulaEditorId&&<p role="alert" style={{padding:8,background:"#fff0d6",color:"#562b00"}}>{scalarModalError.message}</p>}
              <div className="formula-editor-main">
                <section className="formula-editor-compose">
                  <div className="formula-source-head">
                    <label htmlFor="formula-source">Запись</label>
                    <div className="formula-size-editor">
                      <span>Размер</span>
                      <input
                        type="range"
                        min="12"
                        max="72"
                        step="1"
                        value={formulaDraft.fontSize}
                        onChange={(e) => setFormulaDraft({ ...formulaDraft, fontSize: Number(e.target.value) })}
                        aria-label="Размер шрифта формулы"
                      />
                      <input
                        className="formula-size-number"
                        type="number"
                        min="12"
                        max="96"
                        value={formulaDraft.fontSize}
                        onChange={(e) => setFormulaDraft({ ...formulaDraft, fontSize: Math.max(12, Math.min(96, Number(e.target.value) || 12)) })}
                        aria-label="Размер формулы в пикселях"
                      />
                      <span>px</span>
                    </div>
                  </div>
                  <textarea
                    id="formula-source"
                    ref={formulaInput}
                    className="formula-source-input"
                    value={formulaDraft.text}
                    onChange={(e) => setFormulaDraft({ ...formulaDraft, text: e.target.value.slice(0, 10000) })}
                    spellCheck={false}
                    placeholder="Например: x = \\frac{-b \\pm \\sqrt{b^2-4ac}}{2a}"
                  />
                  <div className={`formula-syntax-status ${formulaSyntaxIssue(formulaDraft.text) ? "issue" : "ok"}`}>
                    {formulaSyntaxIssue(formulaDraft.text) || "Синтаксис выглядит нормально"}
                    <span>Ctrl+Enter — сохранить</span>
                  </div>

                  <div className="formula-preview-card">
                    <div className="formula-preview-head">
                      <span>Предпросмотр</span>
                      <div className="formula-color-palette" title="Цвет формулы">
                        {["#20242c","#5355c9","#2f855a","#d97706","#dc4c64","#8b5cf6"].map((value) => (
                          <button
                            key={value}
                            className={formulaDraft.color === value ? "active" : ""}
                            style={{ background: value }}
                            onClick={() => setFormulaDraft({ ...formulaDraft, color: value })}
                            aria-label={`Цвет формулы ${value}`}
                          />
                        ))}
                      </div>
                    </div>
                    <div className="formula-preview-surface">
                      <FormulaView text={formulaDraft.text} fontSize={formulaDraft.fontSize} color={formulaDraft.color}/>
                    </div>
                  </div>
                </section>

                <aside className="formula-palette-panel">
                  <div className="formula-palette-tabs" role="tablist" aria-label="Категории формул">
                    {([
                      ["basic", "Основное"], ["greek", "Греческие"], ["relations", "Знаки"], ["functions", "Функции"], ["geometry", "Геометрия"], ["templates", "Шаблоны"],
                    ] as [FormulaPaletteTab, string][]).map(([tab, label]) => (
                      <button key={tab} className={formulaPaletteTab === tab ? "active" : ""} onClick={() => setFormulaPaletteTab(tab)}>{label}</button>
                    ))}
                  </div>
                  <div className={`formula-palette-grid ${formulaPaletteTab === "templates" ? "templates" : ""}`}>
                    {FORMULA_PALETTES[formulaPaletteTab].map((item, indexValue) => (
                      <button
                        key={`${formulaPaletteTab}-${indexValue}`}
                        title={item.title ?? item.label}
                        onClick={() => insertFormulaSnippet(item.snippet, formulaPaletteTab === "templates")}
                      >
                        {item.label}
                      </button>
                    ))}
                  </div>
                  {formulaHistory.length > 0 && <div className="formula-history"><div><strong>Недавние формулы</strong><button onClick={()=>{setFormulaHistory([]);localStorage.removeItem("onlinerepetitor.formula-history.v54")}}>Очистить</button></div><div>{formulaHistory.map((value,index)=><button key={index} title={value} onClick={()=>insertFormulaSnippet(value,true)}><FormulaView text={value} fontSize={17}/></button>)}</div></div>}
                  <div className="formula-help">
                    <strong>Можно вводить с клавиатуры</strong>
                    <code>x^2</code><code>x_1</code><code>\\frac&#123;a&#125;&#123;b&#125;</code><code>\\sqrt&#123;x&#125;</code>
                    <code>\\alpha</code><code>\\sum_&#123;i=1&#125;^&#123;n&#125;</code>
                    <p>Фигурные скобки объединяют выражение. Команды можно сочетать и вкладывать друг в друга.</p>
                  </div>
                </aside>
              </div>

              {nativeDraftAssistant(formulaEditorId,{kind:"formula",...formulaDraft})}<div className="formula-editor-footer">
                <span>{formulaDraft.text.length} / 10000</span>
                <div>
                  <button className="secondary" onClick={() => void pasteFormulaSource()}>Вставить из буфера</button><button className="secondary" onClick={() => void copyFormulaSource()}><Icon name="copy" size={15}/> Копировать запись</button>
                  <button className="secondary" onClick={() => closeFormulaEditor(false)}>Отмена</button>
                  <button className="primary" onClick={saveFormulaEditor}><Icon name="check" size={15}/> Сохранить</button>
                </div>
              </div>
            </div>
          </div>,document.body
        )}
        <MobileBoardEditorPortal active={(isCoarsePointer||Capacitor.isNativePlatform())&&Boolean(checklistEditorId||flashcardEditorId||quizEditorId||tableEditorId)}>
        {checklistEditorId && checklistDraft && (
          <div className="checklist-editor-backdrop" onPointerDown={() => { cancelStudyEditor("checklist"); }}>
            <div className="checklist-editor-modal" role="dialog" aria-modal="false" aria-label="Редактор чек-листа" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelStudyEditor("checklist"); } if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); saveChecklistEditor(); } }}>
              <div className="checklist-editor-header"><div className="checklist-editor-header-main"><strong>{pendingStudyItem?.id===checklistEditorId?"Создание чек-листа":"Чек-лист / задание"}</strong><span>{checklistDraft.done.filter(Boolean).length} из {checklistDraft.items.length} выполнено</span></div><button onClick={() => { cancelStudyEditor("checklist"); }} aria-label="Закрыть без сохранения"><Icon name="close" size={17}/></button></div>
              <div className="checklist-editor-scroll">
              {studyConflictPanel(checklistEditorId)}
              {pendingStudyItem?.id===checklistEditorId&&<p className="lektrus-study-creation-hint">
                Объект появится на доске только после сохранения. Отмена не создаёт задание.
              </p>}
              <div className="checklist-editor-settings">
                <label className="checklist-title-input"><span>Название</span><input value={checklistDraft.title} maxLength={200} onChange={(e) => setChecklistDraft({ ...checklistDraft, title: e.target.value })}/></label>
                <div className="checklist-editor-style-row">
                  <label><span>Размер</span><input type="range" min="10" max="32" value={checklistDraft.fontSize} onChange={(e) => setChecklistDraft({ ...checklistDraft, fontSize: Number(e.target.value) })}/><strong>{checklistDraft.fontSize}px</strong></label>
                  <LektrusColorPicker userId={authUser.id} compact label="Цвет" value={checklistDraft.color} onChange={value=>setChecklistDraft({ ...checklistDraft, color: value })}/>
                </div>
              </div>
              <div className="checklist-editor-list">
                {checklistDraft.items.map((entry, indexValue) => (
                  <div className="checklist-editor-row" key={indexValue}>
                    <label className="checklist-editor-check"><input type="checkbox" checked={checklistDraft.done[indexValue] ?? false} onChange={(e) => setChecklistDraft((current) => current ? { ...current, done: current.done.map((value, index) => index === indexValue ? e.target.checked : value) } : current)}/><span><Icon name="check" size={13}/></span></label>
                    <input value={entry} maxLength={2000} placeholder={`Пункт ${indexValue + 1}`} onChange={(e)=>changeChecklistPrompt(indexValue,e.target.value)}/>
                    <button disabled={checklistDraft.items.length <= 1} onClick={() => removeChecklistRow(indexValue)} title="Удалить пункт"><Icon name="trash" size={15}/></button>
                  </div>
                ))}
                <button className="checklist-add-row" disabled={checklistDraft.items.length >= 40} onClick={addChecklistRow}><Icon name="plus" size={15}/> Добавить пункт</button>
              </div>
              </div>
              {nativeDraftAssistant(checklistEditorId,{kind:"checklist",...checklistDraft})}<div className="checklist-editor-footer"><span>Ctrl+Enter — сохранить · Esc — закрыть</span><div className="checklist-editor-bulk"><button className="secondary" onClick={() => setChecklistDraft((current) => current ? { ...current, done: current.done.map(() => false) } : current)}>Сбросить отметки</button><button className="secondary" onClick={() => setChecklistDraft((current) => current ? { ...current, done: current.done.map(() => true) } : current)}>Отметить всё</button><button className="secondary" onClick={() => { cancelStudyEditor("checklist"); }}>Отмена</button><button className="primary" onClick={saveChecklistEditor}><Icon name="check" size={15}/> Сохранить</button></div></div>
            </div>
          </div>
        )}
        {flashcardEditorId && flashcardDraft && (
          <div className="flashcard-editor-backdrop" onPointerDown={() => { cancelStudyEditor("flashcard"); }}>
            <div className="flashcard-editor-modal" role="dialog" aria-modal="false" aria-label="Редактор карточки вопрос–ответ" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelStudyEditor("flashcard"); }
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); saveFlashcardEditor(); }
            }}>
              <div className="flashcard-editor-header"><div><strong>{pendingStudyItem?.id===flashcardEditorId?"Создание карточки":"Карточка вопрос–ответ"}</strong><span>Лицевая и обратная стороны одной учебной карточки</span></div><button onClick={() => { cancelStudyEditor("flashcard"); }} aria-label="Закрыть без сохранения"><Icon name="close" size={17}/></button></div>
              {studyConflictPanel(flashcardEditorId)}
              {pendingStudyItem?.id===flashcardEditorId&&<p className="lektrus-study-creation-hint">
                Объект появится на доске только после сохранения. Отмена не создаёт задание.
              </p>}
              <div className="flashcard-editor-body">
                <section className="flashcard-editor-compose">
                  <label><span>Вопрос / лицевая сторона</span><textarea value={flashcardDraft.front} maxLength={5000} onChange={(e) => {const front=e.target.value;setFlashcardDraft(current=>current?{...current,front}:current)}} placeholder="Что нужно вспомнить?"/></label>
                  <label><span>Ответ / обратная сторона</span><textarea value={flashcardDraft.back} maxLength={5000} onChange={(e) => {const back=e.target.value;setFlashcardDraft(current=>current?{...current,back}:current)}} placeholder="Ответ или пояснение"/></label>
                  <div className="flashcard-editor-settings">
                    <label><span>Размер текста</span><input type="range" min="10" max="48" value={flashcardDraft.fontSize} onChange={(e) => setFlashcardDraft({ ...flashcardDraft, fontSize: Number(e.target.value) })}/><strong>{flashcardDraft.fontSize}px</strong></label>
                    <LektrusColorPicker userId={authUser.id} compact label="Цвет" value={flashcardDraft.color} onChange={value=>setFlashcardDraft({ ...flashcardDraft, color: value })}/>
                  </div>
                </section>
                <aside className="flashcard-editor-preview">
                  <strong>Предпросмотр</strong>
                  <div className="flashcard-preview-pair">
                    <FlashcardView item={{ id:"preview-front", kind:"flashcard", x:0,y:0,width:320,height:210,text:flashcardDraft.front,flashcardBack:flashcardDraft.back,flashcardFlipped:false,fontSize:flashcardDraft.fontSize,color:flashcardDraft.color }}/>
                    <FlashcardView item={{ id:"preview-back", kind:"flashcard", x:0,y:0,width:320,height:210,text:flashcardDraft.front,flashcardBack:flashcardDraft.back,flashcardFlipped:true,fontSize:flashcardDraft.fontSize,color:flashcardDraft.color }}/>
                  </div>
                </aside>
              </div>
              {nativeDraftAssistant(flashcardEditorId,{kind:"flashcard",...flashcardDraft})}<div className="flashcard-editor-footer"><span>Ctrl+Enter — сохранить · Esc — закрыть</span><div><button className="secondary" onClick={() => { cancelStudyEditor("flashcard"); }}>Отмена</button><button className="primary" onClick={saveFlashcardEditor}><Icon name="check" size={15}/> Сохранить</button></div></div>
            </div>
          </div>
        )}
        {quizEditorId && quizDraft && (
          <div className="quiz-editor-backdrop" onPointerDown={() => { cancelStudyEditor("quiz"); }}>
            <div className="quiz-editor-modal" role="dialog" aria-modal="false" aria-label="Редактор мини-теста" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => {
              if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancelStudyEditor("quiz"); }
              if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); saveQuizEditor(); }
            }}>
              <div className="quiz-editor-header">
                <div><strong>{pendingStudyItem?.id===quizEditorId?"Создание теста":"Вопрос / мини-тест"}</strong><span>Выберите правильный вариант и при необходимости добавьте пояснение</span></div>
                <button onClick={() => { cancelStudyEditor("quiz"); }} aria-label="Закрыть без сохранения"><Icon name="close" size={17}/></button>
              </div>
              {studyConflictPanel(quizEditorId)}
              {pendingStudyItem?.id===quizEditorId&&<p className="lektrus-study-creation-hint">
                Объект появится на доске только после сохранения. Отмена не создаёт задание.
              </p>}
              <div className="quiz-editor-body">
                <section className="quiz-editor-compose">
                  <label className="quiz-question-editor"><span>Вопрос</span><textarea value={quizDraft.question} maxLength={2000} onChange={(e) => setQuizDraft({ ...quizDraft, question: e.target.value })} placeholder="Введите вопрос…"/></label>
                  <div className="quiz-options-editor-head"><span>Варианты ответа</span><small>Нажмите кружок слева, чтобы назначить правильный ответ</small></div>
                  <div className="quiz-options-editor">
                    {quizDraft.options.map((option, indexValue) => (
                      <div className={`quiz-editor-option ${quizDraft.correct === indexValue ? "correct" : ""}`} key={indexValue}>
                        <label className="quiz-correct-radio" title="Правильный ответ">
                          <input type="radio" name="quiz-correct" checked={quizDraft.correct === indexValue} onChange={() => setQuizDraft({ ...quizDraft, correct: indexValue })}/>
                          <span>{String.fromCharCode(65 + indexValue)}</span>
                        </label>
                        <input value={option} maxLength={2000} placeholder={`Вариант ${String.fromCharCode(65 + indexValue)}`} onChange={(e) => setQuizDraft((current) => current ? { ...current, options: current.options.map((value, index) => index === indexValue ? e.target.value : value) } : current)}/>
                        <button disabled={quizDraft.options.length <= 2} onClick={() => removeQuizOption(indexValue)} title="Удалить вариант"><Icon name="trash" size={15}/></button>
                      </div>
                    ))}
                    <button className="quiz-add-option" disabled={quizDraft.options.length >= 8} onClick={addQuizOption}><Icon name="plus" size={15}/> Добавить вариант</button>
                  </div>
                  <label className="quiz-explanation-editor"><span>Пояснение после показа ответа <small>необязательно</small></span><textarea value={quizDraft.explanation} maxLength={5000} onChange={(e) => setQuizDraft({ ...quizDraft, explanation: e.target.value })} placeholder="Почему ответ правильный?"/></label>
                </section>
                <aside className="quiz-editor-preview">
                  <div className="quiz-preview-head"><strong>Предпросмотр</strong><span>{quizDraft.options.length} вариантов</span></div>
                  <div className="quiz-preview-card">
                    <QuizView item={{
                      id: "quiz-preview", kind: "quiz", x: 0, y: 0, width: 360, height: 320,
                      text: quizDraft.question, quizOptions: quizDraft.options, quizCorrect: quizDraft.correct,
                      quizRevealed: true, quizExplanation: quizDraft.explanation, fontSize: quizDraft.fontSize, color: quizDraft.color,
                    }}/>
                  </div>
                  <div className="quiz-preview-settings">
                    <label><span>Размер</span><input type="range" min="10" max="32" value={quizDraft.fontSize} onChange={(e) => setQuizDraft({ ...quizDraft, fontSize: Number(e.target.value) })}/><strong>{quizDraft.fontSize}px</strong></label>
                    <LektrusColorPicker userId={authUser.id} compact label="Цвет" value={quizDraft.color} onChange={value=>setQuizDraft({ ...quizDraft, color: value })}/>
                  </div>
                </aside>
              </div>
              {nativeDraftAssistant(quizEditorId,{kind:"quiz",...quizDraft})}<div className="quiz-editor-footer"><span>Ctrl+Enter — сохранить · Esc — закрыть</span><div><button className="secondary" onClick={() => { cancelStudyEditor("quiz"); }}>Отмена</button><button className="primary" onClick={saveQuizEditor}><Icon name="check" size={15}/> Сохранить</button></div></div>
            </div>
          </div>
        )}
        {tableEditorId && tableDraft && (
          <div className="table-editor-backdrop" onPointerDown={() => { saveTableEditor(); }}>
            <div className="table-editor-modal" role="dialog" aria-modal="false" aria-label="Редактирование таблицы" onPointerDown={(e) => e.stopPropagation()}>
              <div className="table-editor-header">
                <div><strong>Таблица</strong><span>{tableDraft.rows} строк × {tableDraft.cols} столбцов</span></div>
                <button onClick={() => { saveTableEditor(); }} aria-label="Закрыть"><Icon name="close" size={17}/></button>
              </div>
              <div className="table-editor-controls">
                <span className="table-editor-dimension-control"><span>Строки</span><button onClick={() => resizeTableDraft(-1,0)} disabled={tableDraft.rows <= 1}><Icon name="minus" size={14}/></button><strong>{tableDraft.rows}</strong><button onClick={() => resizeTableDraft(1,0)} disabled={tableDraft.rows >= 20}><Icon name="plus" size={14}/></button></span>
                <i/>
                <span className="table-editor-dimension-control"><span>Столбцы</span><button onClick={() => resizeTableDraft(0,-1)} disabled={tableDraft.cols <= 1}><Icon name="minus" size={14}/></button><strong>{tableDraft.cols}</strong><button onClick={() => resizeTableDraft(0,1)} disabled={tableDraft.cols >= 12}><Icon name="plus" size={14}/></button></span>
                <i/>
                <label className="table-header-toggle"><input type="checkbox" checked={tableDraft.header} onChange={(e) => setTableDraft({ ...tableDraft, header: e.target.checked })}/><span>Первая строка — заголовок</span></label>
                <i/>
                <label className="table-font-control"><span>Текст</span><input type="range" min="9" max="32" step="1" value={tableDraft.fontSize} onChange={(e) => setTableDraft({ ...tableDraft, fontSize: Number(e.target.value) })}/><strong>{tableDraft.fontSize}px</strong></label>
                <i/>
                <span className="table-clipboard-controls"><button type="button" onClick={()=>void pasteTableTsv()}>Вставить TSV</button><button type="button" onClick={()=>void copyTableTsv()}>Копировать TSV</button></span><i/>
                <span className="table-style-controls">
                  <button className={tableDraft.align === "left" ? "active" : ""} onClick={() => setTableDraft({ ...tableDraft, align: "left" })} title="По левому краю">≡</button>
                  <button className={tableDraft.align === "center" ? "active" : ""} onClick={() => setTableDraft({ ...tableDraft, align: "center" })} title="По центру">≣</button>
                  <button className={tableDraft.align === "right" ? "active" : ""} onClick={() => setTableDraft({ ...tableDraft, align: "right" })} title="По правому краю">≡</button>
                  <button className={tableDraft.stripe ? "active" : ""} onClick={() => setTableDraft({ ...tableDraft, stripe: !tableDraft.stripe })} title="Чередовать строки">▤</button>
                  <button className={tableDraft.compact ? "active" : ""} onClick={() => setTableDraft({ ...tableDraft, compact: !tableDraft.compact })} title="Компактные строки">↕</button>
                </span>
              </div>
              {tableModalConflict?.id===tableEditorId&&<div role="alert" style={{padding:8,background:"#fff0d6",color:"#562b00"}}>
                <p>{tableModalConflict.message}</p>
                <button type="button" onClick={()=>{
                  const base=modalEditorBase.current,latest=itemsRef.current.find(item=>item.id===tableEditorId);
                  const conflict=base?tableGridConflict(base,{...base,...tablePatch(tableDraft,base)},latest):null;
                  if(conflict)downloadTableRecovery([conflict]);
                  else if(base){const grid=readTableGrid({...base,...tablePatch(tableDraft,base)});const before=readTableGrid(base);
                    if(grid&&before)downloadTableRecovery([{id:base.id,at:Date.now(),reason:latest?"locked-table":"deleted-table",base:before,local:grid,remote:readTableGrid(latest)}]);
                  }

                }}>Скачать черновик</button>
                {tableModalConflict.archived&&<button type="button" onClick={()=>{
                  if(!membershipCanSend())return;
                  const latest=itemsRef.current.find(item=>item.id===tableEditorId);
                  const base=modalEditorBase.current;
                  const conflict=base?tableGridConflict(base,{...base,...tablePatch(tableDraft,base)},latest):null;
                  if(conflict&&!rememberTableConflicts([conflict])){
                    setTableModalConflict({id:tableEditorId,archived:false,message:"Не удалось сохранить новый текст черновика. Скачайте его или освободите место."});return;
                  }
                  if(latest?.kind==="table"&&!latest.locked)openTableEditor(latest);
                  else{setTableEditorId(null);setTableDraft(null);setTableModalConflict(null)}
                }}>Закрыть черновик и открыть актуальную</button>}
              </div>}
              {/* Keep the column controls and cells in the same scroll geometry on
                  narrow sidebars, mobile and wide tables. */}
              <div className="table-editor-grid-scroll" role="region" aria-label="Ячейки и столбцы таблицы" tabIndex={0}>
                <div className="table-editor-grid-content" style={{ minWidth: tableDraft.cols * 120 + (tableDraft.cols - 1) * 4 + 16 }}>
              <div className="table-editor-column-tools" style={{ gridTemplateColumns: `repeat(${tableDraft.cols}, minmax(120px, 1fr))` }}>
                {Array.from({ length: tableDraft.cols }, (_, col) => <div key={col}><button onClick={() => addTableColAt(col + 1)} disabled={tableDraft.cols >= 12} title="Добавить столбец справа">+</button><button onClick={() => removeTableColAt(col)} disabled={tableDraft.cols <= 1} title="Удалить столбец">×</button></div>)}
              </div>
              <div className="table-editor-grid" style={{ gridTemplateColumns: `repeat(${tableDraft.cols}, minmax(120px, 1fr))` }}>
                {tableDraft.cells.map((cell, indexValue) => (
                  <textarea key={`${tableDraft.rows}-${tableDraft.cols}-${indexValue}`} className={`${tableDraft.header && indexValue < tableDraft.cols ? "table-editor-header-cell" : ""} ${tableDraft.stripe && Math.floor(indexValue / tableDraft.cols) % 2 === 1 ? "table-editor-striped-cell" : ""}`} style={{ fontSize: tableDraft.fontSize, textAlign: tableDraft.align, minHeight: tableDraft.compact ? 46 : undefined }} value={cell} placeholder={tableDraft.header && indexValue < tableDraft.cols ? `Заголовок ${indexValue + 1}` : "Текст"} onChange={(e) => setTableDraft((current) => current ? { ...current, cells: current.cells.map((value, cellIndex) => cellIndex === indexValue ? e.target.value : value) } : current)} />
                ))}
              </div>
                </div>
              </div>
              <div className="table-editor-row-tools">
                <button onClick={() => addTableRowAt(tableDraft.rows)} disabled={tableDraft.rows >= 20}><Icon name="plus" size={14}/> Добавить строку</button>
                <button onClick={() => removeTableRowAt(tableDraft.rows - 1)} disabled={tableDraft.rows <= 1}>× Последняя строка</button>
              </div>
              {nativeDraftAssistant(tableEditorId,{kind:"table",...tableDraft})}<div className="table-editor-footer"><span>{tableDraft.header ? "Первая строка выделена как заголовок." : "Все строки отображаются одинаково."}</span><div><button className="secondary" disabled={tableSaving} onClick={() => { setTableEditorId(null); setTableDraft(null); }}>Отмена</button><button className="primary" disabled={tableSaving} onClick={saveTableEditor}><Icon name="check" size={15}/> {tableSaving?"Сохранение…":"Сохранить"}</button></div></div>
            </div>
          </div>
        )}
        </MobileBoardEditorPortal>
        {tool === "connector" && (
          <div className="connector-settings">
            <div className="connector-style-buttons">
              <button className={connectorStyle === "line" ? "active" : ""} onClick={() => setConnectorStyle("line")} title="Линия"><Icon name="line" size={17} /></button>
              <button className={connectorStyle === "arrow" ? "active" : ""} onClick={() => setConnectorStyle("arrow")} title="Стрелка"><Icon name="arrow-one" size={17} /></button>
              <button className={connectorStyle === "double" ? "active" : ""} onClick={() => setConnectorStyle("double")} title="Двусторонняя стрелка"><Icon name="arrow-double" size={17} /></button>
              <span className="connector-settings-separator" />
              <button className={connectorRouting === "straight" ? "active" : ""} onClick={() => setConnectorRouting("straight")} title="Прямая связь"><Icon name="line" size={17} /></button>
              <button className={connectorRouting === "elbow" ? "active" : ""} onClick={() => setConnectorRouting("elbow")} title="Ломаная связь"><Icon name="elbow" size={17} /></button>
            </div>
            <LektrusColorPicker userId={authUser.id} compact label="Цвет" value={color} onChange={setColor}/>
            <label>Толщина <input type="range" min={1} max={8} value={connectorWeight} onChange={(e) => setConnectorWeight(Number(e.target.value))} /><span>{connectorWeight}px</span></label>
            <label>Наконечник <select aria-label="Форма наконечника" value={arrowHeadStyle} onChange={e=>setArrowHeadStyle(e.target.value as ArrowHeadStyle)}><option value="triangle">Треугольник</option><option value="open">Открытый</option><option value="stealth">Заострённый</option><option value="diamond">Ромб</option><option value="oval">Овал</option></select></label><label>Размер наконечника <input aria-label="Размер наконечника" type="range" min={4} max={24} value={arrowHeadSize} onChange={e=>setArrowHeadSize(Number(e.target.value))}/><span>{arrowHeadSize}px</span></label><span className="connector-hint">Тяните мышью · Shift — угол 45°</span>
          </div>
        )}
        {tool === "shape" && shapeType===null && (
          <div className="lektrus-figures-floating" role="group" aria-label="Фигуры 2D и 3D"
            onPointerDown={e=>e.stopPropagation()}>
            <LektrusElementsCatalogue {...elementCatalogueProps} figuresOnly/>
            <p className="lektrus-figures-footnote">Выберите 2D-фигуру и нажмите на доску. Объёмные фигуры открываются в редакторе.</p>
          </div>
        )}

{canEdit&&<nav className="mobile-board-tools" aria-label="Основные инструменты">
          <div className="mobile-tool-cluster mobile-tool-cluster-navigation" aria-label="Навигация">
            {lectrisTouchDockTools.slice(0,1).map((id)=>{const t=tools.find(x=>x.id===id)!;return <button key={id} type="button" data-interface-control={id} aria-label={t.label} title={toolShortLabel[id]} className={tool===id?"active":""} onClick={()=>{finishEdit();setTool(id);setMobileToolsOpen(false)}}><Icon name={t.icon} size={20}/></button>})}
            <button type="button" data-lektrus-hand-tool="true" className={tool==="hand"?"active":""} aria-label="Рука — перемещать доску одним пальцем" title="Рука" aria-pressed={tool==="hand"} onClick={()=>{finishEdit();setTool("hand");setMobileToolsOpen(false);setSelected([])}}><Icon name="hand" size={20}/></button>
            {lectrisTouchDockTools.slice(1,2).map((id)=>{const t=tools.find(x=>x.id===id)!;return <button key={id} type="button" data-interface-control={id} aria-label={t.label} title={toolShortLabel[id]} className={tool===id?"active":""} onClick={()=>{finishEdit();if(id==="eraser")setSpace(false);setTool(id);setMobileToolsOpen(false)}}><Icon name={t.icon} size={20}/></button>})}
          </div>
          <span className="mobile-tool-separator" aria-hidden="true"/>
          <div className="mobile-tool-cluster mobile-tool-cluster-create" aria-label="Создание">
            {lectrisTouchDockTools.slice(2).map((id)=>{const t=tools.find(x=>x.id===id)!;return <div key={id} className="mobile-tool-with-geometry"><button type="button" data-interface-control={id} aria-label={t.label} title={toolShortLabel[id]} className={tool===id?"active":""} onClick={()=>{finishEdit();if(id==="eraser")setSpace(false);setTool(id);setMobileToolsOpen(false)}}><Icon name={t.icon} size={20}/></button>{id==="eraser"&&<GeometryInstruments mobile view={view} boardRef={board}
              instruments={sharedInstruments} onAdd={addSharedInstrument}
              onUpdate={updateSharedInstrument} onPreview={previewSharedInstrument} onRemove={removeSharedInstrument}
              editable={canEdit} renderOverlays={false} />}</div>})}
          </div>
          <span className="mobile-tool-separator" aria-hidden="true"/>
          {canUseMathSubjects&&<button type="button" className={`lektrus-mobile-subject-trigger ${subjectToolsOpen?"active":""}`} aria-label="Предметные инструменты" title="Предметные инструменты" aria-haspopup="dialog" aria-controls="lektrus-subject-tools-panel" aria-expanded={subjectToolsOpen} onClick={e=>toggleSubjectTools(e.currentTarget)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5.5c3.4-.9 6.4-.6 9 1.4 2.6-2 5.6-2.3 9-1.4v13c-3.4-.9-6.4-.6-9 1.4-2.6-2-5.6-2.3-9-1.4z"/><path d="M12 7v13M6 10h3M15 10h3M6 13h2M15 13h2"/></svg></button>}
          <button type="button" className={`mobile-tools-more ${mobileToolsOpen?"active":""}`} aria-label="Все инструменты" title="Все инструменты" aria-expanded={mobileToolsOpen} onClick={()=>setMobileToolsOpen(v=>!v)}><Icon name={mobileToolsOpen?"chevron-left":"plus"} size={20}/></button>
        </nav>}
        {canEdit&&mobileToolsOpen&&<section className="mobile-tools-sheet" aria-label="Все инструменты">
          <div className="mobile-tools-sheet-head"><strong>Инструменты</strong><div className="mobile-tools-sheet-head-actions"><button type="button" title="Настроить основные инструменты" aria-label="Настроить основные инструменты" onClick={()=>{setMobileToolsOpen(false);setLectrisCustomizeOpen(true)}}><Icon name="settings" size={18}/></button>{showBoardAi&&<button type="button" onClick={()=>{setMobileToolsOpen(false);openBoardAi()}} aria-label="AI-помощник" title="AI-помощник"><Icon name="robot" size={18}/></button>}<button type="button" className="mobile-command-search" onClick={()=>{setMobileToolsOpen(false);setCommandPaletteQuery("");setCommandPaletteIndex(0);setCommandPaletteOpen(true)}} aria-label="Найти инструмент" title="Найти инструмент"><Icon name="search" size={18}/></button><button type="button" onClick={()=>setMobileToolsOpen(false)} aria-label="Закрыть">×</button></div></div>
          <div className="mobile-tools-groups">
            {mobileToolGroups.map(group=>({...group,label:!realBoardUI&&group.tools.includes("linkmedia")?"Фото / PDF":group.label,tools:group.tools.filter(id=>id!=="formula"&&toolAllowedForRole(id))})).filter(group=>group.tools.length>0).map(group=><div className="mobile-tools-group" key={group.label}><span>{group.label}</span>{["Текст","Фигуры","Таблицы и диаграммы"].includes(group.label)?<div className="lektrus-mobile-elements-catalogue"><LektrusElementsCatalogue {...elementCatalogueProps} mode={group.label==="Текст"?"text":group.label==="Фигуры"?"shapes":"data"}/></div>:<div>{group.tools.map(id=>{const t=tools.find(x=>x.id===id)!;return <button key={id} type="button" className={tool===id?"active":""} title={id==="linkmedia"?"Видео прикрепляется по ссылке":t.label} aria-label={id==="linkmedia"?"Видео":t.label} onClick={()=>{finishEdit();if(id==="eraser")setSpace(false);setTool(id);setMobileToolsOpen(false)}}><Icon name={t.icon} size={19}/><small>{toolShortLabel[id]}</small></button>})}</div>}</div>)}
          </div>
        </section>}
        {canEdit&&<aside ref={adaptiveToolbarRef} className={`toolbar compact-toolbar ${desktopToolsExpanded?"expanded":""}`} aria-label="Инструменты">
          <div className="toolbar-pinned" aria-label="Основные инструменты">
            {(["select","lasso",...(isCoarsePointer?["hand"]:[]),...lectrisPinned] as Tool[]).map(id=>{const t=tools.find(x=>x.id===id)!;return <button key={id} data-interface-control={id} aria-label={t.label} title={toolShortLabel[id]} className={`tool-button ${tool===id?"active":""}`} onClick={()=>{finishEdit();if(id==="eraser")setSpace(false);setTool(id);setDesktopToolsExpanded(false)}}><Icon name={t.icon} size={19}/><span className="tool-tooltip">{toolShortLabel[id]}</span></button>})}
          </div>
          <span className="toolbar-section-line" aria-hidden="true"/>
          <div className="lektrus-desktop-sections" aria-label="Разделы инструментов">
            {desktopToolSections.filter(g=>g.ids.some(toolAllowedForRole)).map(group=><button key={group.id} type="button" className={`tool-button ${desktopToolsExpanded&&desktopToolSection===group.id?"active":""}`} aria-label={group.label} title={group.label} aria-expanded={desktopToolsExpanded&&desktopToolSection===group.id} onClick={()=>{if(desktopToolSection===group.id)setDesktopToolsExpanded(v=>!v);else{setDesktopToolSection(group.id);setDesktopToolsExpanded(true)}}}><span className="lektrus-section-icon" aria-hidden="true"><Icon name={group.icon} size={22}/></span><span className="tool-tooltip">{group.label}</span></button>)}
          </div>
          {canUseMathSubjects&&<button type="button" className={`tool-button lektrus-desktop-subject-trigger ${subjectToolsOpen?"active":""}`} aria-label="Предметные инструменты" title="Предметные инструменты" aria-expanded={subjectToolsOpen} aria-haspopup="dialog" aria-controls="lektrus-subject-tools-panel" onClick={e=>toggleSubjectTools(e.currentTarget)}><svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 5.5c3.4-.9 6.4-.6 9 1.4 2.6-2 5.6-2.3 9-1.4v13c-3.4-.9-6.4-.6-9 1.4-2.6-2-5.6-2.3-9-1.4z"/><path d="M12 7v13M6 10h3M15 10h3M6 13h2M15 13h2"/></svg><span className="tool-tooltip">Предметные инструменты</span></button>}
          <div className="lektrus-toolbar-measure" aria-label="Измерительные инструменты">
            <GeometryInstruments view={view} boardRef={board}
              portalContainer={instrumentViewportHost}
              instruments={sharedInstruments} onAdd={addSharedInstrument}
              onUpdate={updateSharedInstrument} onPreview={previewSharedInstrument} onRemove={removeSharedInstrument}
              editable={canEdit} renderOverlays />
          </div>
          <button type="button" className="toolbar-more" aria-label={desktopToolsExpanded?"Закрыть меню инструментов":"Открыть все инструменты"} title={desktopToolsExpanded?"Закрыть меню инструментов":"Ещё инструменты"} aria-controls="lektrus-tool-overflow" aria-haspopup="dialog" onClick={()=>setDesktopToolsExpanded(v=>!v)} aria-expanded={desktopToolsExpanded}>
            <Icon name={desktopToolsExpanded?"chevron-left":"plus"} size={16}/><span className="tool-tooltip">{desktopToolsExpanded?"Свернуть":"Ещё инструменты"}</span>
          </button>
          {showBoardAi&&<button type="button" className="toolbar-ai-button" title="AI-помощник по доске" aria-label="AI-помощник по доске" onClick={openBoardAi} aria-expanded={boardAiOpen&&!boardAiCollapsed}>
            <Icon name="robot" size={18}/><span className="tool-tooltip">AI-помощник</span>
          </button>}
          <button type="button" className="toolbar-command-search" title="Найти инструмент · Ctrl+K" aria-label="Найти инструмент" onClick={()=>{setCommandPaletteQuery("");setCommandPaletteIndex(0);setCommandPaletteOpen(true)}}>
            <Icon name="search" size={17}/><span className="tool-tooltip">Найти инструмент</span>
          </button>
          <button type="button" className="lectris-tools-configure" title="Настроить инструменты" aria-label="Настроить инструменты" onClick={()=>setLectrisCustomizeOpen(true)}>
            <Icon name="settings" size={17}/><span className="tool-tooltip">Настроить</span>
          </button>
        </aside>}
        {!canEdit&&<div className="viewer-shared-instruments"><GeometryInstruments view={view} boardRef={board} portalContainer={instrumentViewportHost} instruments={sharedInstruments} onAdd={addSharedInstrument} onUpdate={updateSharedInstrument} onPreview={previewSharedInstrument} onRemove={removeSharedInstrument} editable={false} renderOverlays /></div>}
        {canEdit&&desktopToolsExpanded&&<LektrusToolOverflow anchor={adaptiveToolbarRef.current} onClose={()=>setDesktopToolsExpanded(false)}>
          <header className="lektrus-tool-overflow-head">
            <div><strong>Инструменты</strong><small>Выберите нужный инструмент</small></div>
            <button type="button" aria-label="Закрыть меню инструментов" onClick={()=>setDesktopToolsExpanded(false)}><Icon name="close" size={17}/></button>
          </header>
          <div className="lektrus-tool-overflow-content">
            {desktopToolSections.filter(g=>g.id===desktopToolSection).map(group=><div className={`lektrus-tool-overflow-group lektrus-tool-overflow-group--${group.id}`} key={group.id}>
              <div className="lektrus-tool-overflow-group-title">{group.label}</div>
              {["create","shapes","data"].includes(group.id)?<LektrusElementsCatalogue {...elementCatalogueProps} mode={group.id==="create"?"text":group.id==="shapes"?"shapes":"data"}/>:(
                <div className="lektrus-tool-overflow-grid">
                  {group.ids.filter(id=>id!=="formula"&&id!=="graph"&&toolAllowedForRole(id)).map(id=>{
                    const t=tools.find(x=>x.id===id)!;
                    return <button key={id} type="button" title={id==="linkmedia"?undefined:t.label}
                      aria-label={id==="linkmedia"?"Видео":t.label}
                      className={tool===id?"active":""}
                      onClick={()=>{finishEdit();setTool(id);setDesktopToolsExpanded(false)}}>
                      <span className="lektrus-tool-overflow-icon"><Icon name={t.icon} size={20}/></span>
                      <span>{toolShortLabel[id]}</span>
                      {id==="linkmedia"&&<span className="lektrus-video-hover-hint" role="tooltip">Видео прикрепляется по ссылке</span>}
                    </button>;
                  })}
                </div>
              )}
            </div>)}
          </div>
        </LektrusToolOverflow>}
        {canUseMathSubjects&&subjectToolsOpen&&<LektrusSubjectToolsPanel anchor={subjectToolsAnchor} subject={lectrisBoardOrganization.subject} canChangeSubject={canChangeBoardMetadata} subjects={subjectCategories.filter(Boolean)} tools={mathematicalSubjectTools.filter(entry=>canEdit&&toolAllowedForRole(entry.id==="math-formula"?"formula":"graph")).map(entry=>({id:entry.id,label:entry.label,description:entry.description,group:entry.group,icon:<LektrusSubjectToolIcon id={entry.id} size={24}/>}))} onClose={()=>setSubjectToolsOpen(false)} onSubjectChange={subject=>{if(canEdit)changeBoardSubject(subject)}} onChoose={id=>{const outcome=chooseSubjectTool(id,false);if(outcome.kind==="blocked")setNotice(outcome.notice);}}/>}
        {canEdit&&lectrisCustomizeOpen&&<LectrisToolbarSettings
          tools={tools.filter(t=>(realBoardUI||t.id!=="linkmedia")&&t.id!=="hand"&&t.id!=="select"&&t.id!=="lasso"&&t.id!=="graph"&&t.id!=="formula").map(t=>({id:t.id,label:toolShortLabel[t.id],available:toolAllowedForRole(t.id)}))}
          pinned={lectrisPinned} defaults={lectrisDefaultPinned}
          onChange={next=>setLectrisPinned(next.filter((id):id is Tool=>id!=="formula"&&id!=="graph"&&tools.some(t=>t.id===id)))}
          onClose={()=>setLectrisCustomizeOpen(false)}/>}
        {!isStudent&&attachmentRequests.length>0&&(()=>{
          const request=attachmentRequests[Math.min(attachmentRequestIndex,attachmentRequests.length-1)];
          return <aside className="teacher-media-request" onPointerDown={e=>e.stopPropagation()}>
            <div className="teacher-media-request-head"><div><b>Ученик хочет добавить вложение</b><span>{request.studentName} · {request.name}</span></div><strong>{attachmentRequestIndex+1}/{attachmentRequests.length}</strong></div>
            <AttachmentRequestPreview request={request} boardId={boardSummary.id}/>
            {attachmentRequests.length>1&&<div className="teacher-media-request-nav"><button disabled={attachmentRequestIndex<=0} onClick={()=>setAttachmentRequestIndex(i=>Math.max(0,i-1))}>‹</button><span>Запросы на согласование</span><button disabled={attachmentRequestIndex>=attachmentRequests.length-1} onClick={()=>setAttachmentRequestIndex(i=>Math.min(attachmentRequests.length-1,i+1))}>›</button></div>}
            <div className="teacher-media-request-actions"><button onClick={()=>void openAttachmentRequest(request)}>Открыть</button><button className="reject" onClick={()=>rejectAttachmentRequest(request)}>Отклонить</button><button className="approve" onClick={()=>approveAttachmentRequest(request)}>Одобрить</button></div>
          </aside>
        })()}
        {isStudent&&pendingAttachmentRequests.length>0&&<aside className="student-media-pending" onPointerDown={e=>e.stopPropagation()}>
          <div><Icon name="media" size={17}/><span><b>На согласовании</b><small>{pendingAttachmentRequests.length===1?pendingAttachmentRequests[0].name:`Вложений: ${pendingAttachmentRequests.length}`}</small></span></div>
          <button onClick={()=>{for(const request of pendingAttachmentRequests)sendAttachmentRequest(request);setNotice("Запрос повторно отправлен преподавателю")}}>Отправить снова</button>
        </aside>}
        {showBoardAi&&boardAiOpen&&aiRenderedScope.current===aiScope&&<div className={`board-ai-overlay board-ai-dock-${aiPanel.layout.mode}${aiPanel.layout.height<250?" is-short":""}${boardAiCollapsed?" is-collapsed":""}`} style={{left:aiPanel.layout.left,top:aiPanel.layout.top,width:aiPanel.layout.width,height:aiPanel.layout.height}}>
          <section className={`board-ai-panel ${boardAiMode==="assistant"?"has-assistant":""}`} role="complementary" aria-label="AI-помощник по доске" onKeyDown={e=>{if(e.key==="Escape"&&!e.nativeEvent.isComposing){e.preventDefault();e.stopPropagation();if(!boardAiCollapsed)collapseBoardAi();}}}>
            {!boardAiCollapsed&&<div className="board-ai-resize-handle" role="separator" aria-label="Размер панели помощника" aria-orientation={aiPanel.layout.mode==="side"?"vertical":"horizontal"} aria-valuemin={aiPanel.layout.minSize} aria-valuemax={aiPanel.layout.maxSize} aria-valuenow={Math.round(aiPanel.layout.size)} tabIndex={0} {...aiPanel.resize}/>}
            <header><div className="board-ai-title"><Icon name="robot" size={20}/><div><strong>Помощник</strong><span>{pendingBoardAgentPlan.current||pendingObjectResponse.current||pendingExperiment.current?"План ждёт подтверждения":boardAiGenerating||boardAssistantBusy?"Выполняется запрос…":"Работа с доской"}</span></div></div><button type="button" onClick={()=>boardAiCollapsed?setBoardAiCollapsed(false):collapseBoardAi()} aria-expanded={!boardAiCollapsed} aria-label={boardAiCollapsed?"Развернуть помощника":"Свернуть помощника"} title={boardAiCollapsed?(pendingBoardAgentPlan.current||pendingObjectResponse.current||pendingExperiment.current?"Развернуть помощника · план ждёт подтверждения":"Развернуть помощника"):"Свернуть помощника"}>{boardAiCollapsed?"+":"−"}{boardAiCollapsed&&(pendingBoardAgentPlan.current||pendingObjectResponse.current||pendingExperiment.current||boardAssistantBusy||boardAiGenerating)&&<span className="board-ai-collapsed-indicator" aria-hidden="true"/>}</button>{!boardAiCollapsed&&<button type="button" onClick={closeBoardAi} aria-label="Закрыть" title="Закрыть помощника">×</button>}</header>
            {!boardAiCollapsed&&<><nav className="board-ai-mode-tabs" aria-label="Режим помощника">
              <button type="button" className={boardAiMode==="assistant"?"active":""} disabled={boardAiGenerating} onClick={()=>setBoardAiMode("assistant")}>Работа с доской</button>
              <button type="button" className={boardAiMode==="assignment"?"active":""} disabled={!canCreateAssignments||boardAssistantBusy} onClick={()=>{pendingBoardAgentPlan.current=null;pendingObjectResponse.current=null;pendingExperiment.current=null;aiTutorDialogue.current=null;clearBoardOcr();setBoardAiMode("assignment")}}>Подготовить задание</button>
            </nav>
            {boardAiMode==="assistant"?<div className="board-ai-assistant">
              <div className="board-ai-history-scroll" ref={aiHistoryScroll} onScroll={e=>{const v=e.currentTarget;aiHistoryAtBottom.current=v.scrollHeight-v.scrollTop-v.clientHeight<50;}}>
              <div className="board-ai-chat-log" role="log" aria-live="polite">
                {!boardAssistantMessages.length&&<div className="board-ai-chat-intro"><b>Чем помочь?</b><span>Задайте учебный вопрос, попросите пошаговое решение или выделите формулу с условием или список и укажите номер задания. Можно также управлять объектами и готовить задания.</span></div>}
                {boardAssistantMessages.map(message=><div key={message.id} className={`board-ai-chat-message ${message.role}`}><small>{message.role==="user"?"Вы":"Помощник"}</small><p>{message.text}</p></div>)}
                {boardAssistantBusy&&<div className="board-ai-chat-pending" role="status">Помощник выполняет запрос…</div>}
              </div>
              {!boardAssistantMessages.length&&<div className="board-ai-suggestions">
                {["Реши 2x + 3 = 11","Объясни правило -тся и -ться","Реши выделенное","Подскажи, как решить 2x + 3 = 11","Сводка доски","Покажи историю изменений","Найди формулу на доске","Создай формулу: F = ma","Создай таблицу: Величина | Обозначение; Сила | F","Создай фрейм: План урока",...(canCreateAssignments?["Подготовь 3 задания по математике на дроби"]:[])].map(prompt=><button type="button" key={prompt} onClick={()=>void runBoardAssistant(prompt)}>{prompt}</button>)}
              </div>}

              {ocrSourceKey&&<div className="board-ai-ocr">
                {!ocrView&&<button type="button" className="secondary" disabled={boardAssistantBusy} onClick={()=>void startBoardOcr()}>Распознать текст выделенного изображения</button>}
                {ocrView?.status==="running"&&<><p role="status">Локальное распознавание… {Math.round((ocrView.progress??0)*100)}%</p><button type="button" onClick={clearBoardOcr}>Отменить распознавание</button></>}
                {ocrView?.status==="error"&&<><p role="alert">{ocrView.text}</p>{ocrView.cropUrl&&<img src={ocrView.cropUrl} alt="Видимая область оригинала"/>}<button type="button" onClick={clearBoardOcr}>Закрыть</button></>}
                {ocrView?.status==="review"&&<><strong>Проверьте распознанный печатный текст {ocrView.candidate==="enhanced"?"(вариант освещения)":"(оригинал)"}</strong><small>OCR оценивает уверенность примерно в {Math.round(ocrView.confidence??0)}%. Это не точность. Формулы, рукопись, знаки и числа могут быть распознаны неверно. Сравните с видимой областью и исправьте текст.</small>
                  <div className="board-ai-ocr-compare"><img src={ocrView.cropUrl} alt="Видимая область выбранного изображения"/><textarea aria-label="Проверенный текст условия" value={ocrView.text} maxLength={12000} onChange={event=>setOcrView({...ocrView,text:event.target.value,checked:false})}/></div>
                  {FORMULA_PHOTO_ENABLED&&ocrView.formulaSource&&ocrView.cropUrl&&<BoardFormulaPhotoReview key={JSON.stringify(ocrView.formulaSource)} cropUrl={ocrView.cropUrl} source={ocrView.formulaSource}
                    isCurrent={()=>!!ocrReview.current?.options.isCurrent()&&remoteVersion.current===ocrView.formulaSource?.sourceRevision}
                    onUse={text=>setOcrView(old=>old?.status==="review"?{...old,text,checked:false}:old)}/>}
                  <details><summary>Неотредактированный результат выбранного варианта OCR</summary><pre>{ocrView.raw}</pre></details>
                  <small>Особенно проверьте: {ocrCriticalTokens(ocrView.text).join(" · ")||"числа, единицы и символы"}</small>
                  <label><input type="checkbox" disabled={ocrCompare?.status==="running"} checked={ocrView.checked===true} onChange={event=>setOcrView({...ocrView,checked:event.target.checked})}/> Сверил текст с видимой областью изображения</label>
                  <div><button type="button" onClick={clearBoardOcr}>Отмена</button><button type="button" disabled={!ocrView.checked||!ocrView.text.trim()||boardAssistantBusy||ocrCompare?.status==="running"} onClick={()=>void applyReviewedOcr("solve")}>Проверил текст · решить</button>{lectrisBoardOrganization.subject==="Физика"&&<button type="button" disabled={!ocrView.checked||!ocrView.text.trim()||boardAssistantBusy||ocrCompare?.status==="running"} onClick={()=>void applyReviewedOcr("model")}>Проверил текст · подготовить модель</button>}</div></>}
                {ocrSourceRaster.current&&ocrView?.status!=="running"&&<div className="board-ai-illumination" aria-label="Сравнение освещения">
                  {!ocrCompare&&<button type="button" disabled={boardAssistantBusy} onClick={()=>void startOcrIlluminationCompare()}>Сравнить вариант освещения</button>}
                  {ocrCompare?.status==="running"&&<><p role="status">Проверяем освещение локально…</p><button type="button" onClick={clearBoardOcr}>Отменить сравнение и распознавание</button></>}
                  {ocrCompare?.status==="none"&&<small>Подходящий вариант освещения не найден. Оригинал сохранён.</small>}
                  {ocrCompare?.status==="error"&&<small role="alert">Сравнение не завершилось. Оригинал не изменён.</small>}
                  {ocrCompare?.status==="ready"&&<><small>Это дополнительный вариант, не доказательство точности. Проверьте числа, знаки и единицы по оригиналу.</small><div className="board-ai-illumination-pair"><div><b>Оригинал</b><img src={ocrSourceRaster.current.cropUrl} alt="Оригинальная видимая область"/><pre>{ocrSourceRaster.current.original?.text??"Нет исходного текста"}</pre>{ocrSourceRaster.current.original&&<button type="button" onClick={()=>chooseOcrCandidate("original")}>Выбрать текст оригинала</button>}</div><div><b>Вариант освещения</b><img src={ocrCompare.cropUrl} alt="Локальный вариант освещения"/><pre>{ocrCompare.raw}</pre><button type="button" onClick={()=>chooseOcrCandidate("enhanced")}>Выбрать текст варианта</button></div></div></>}
                </div>}
              </div>}
              </div>
              {(pendingBoardAgentPlan.current||pendingObjectResponse.current||pendingExperiment.current)&&<div className="board-ai-plan-actions" role="group" aria-label="Подтверждение плана"><button type="button" className="secondary" disabled={boardAssistantBusy} onClick={()=>void runBoardAssistant("Отмени план")}>Отменить план</button><button type="button" className="primary" disabled={boardAssistantBusy} onClick={()=>void runBoardAssistant("Выполни план")}>Выполнить план</button></div>}
              <form className="board-ai-chat-compose" onSubmit={event=>{event.preventDefault();void runBoardAssistant(boardAssistantInput)}}>
                <input value={boardAssistantInput} onChange={event=>setBoardAssistantInput(event.target.value)} placeholder="Задача, вопрос или команда…" aria-label="Команда для помощника"/>
                <button type="submit" className="primary" disabled={!boardAssistantInput.trim()||boardAssistantBusy||boardAiGenerating}>{boardAssistantBusy?"…":"Отправить"}</button>
              </form>
              <small className="board-ai-local-note">Работает локально. Поддерживает отдельные виды учебных задач и уточнения по шагам; непроверенные ответы не выдумывает. Команды могут менять доску.</small>
            </div>:<div className="board-ai-assignment-body">
            {(canCreateAssignments)&&<>
            <div className="board-ai-types" aria-label="Формат учебного материала">
              {([["assignment","Задание"],["quiz","Проверочная"],["flashcards","Карточки"]] as const).map(([kind,label])=><button type="button" key={kind} aria-pressed={boardAiTool===kind} className={boardAiTool===kind?"active":""} onClick={()=>{discardAiDraft();setBoardAiTool(kind)}}>{label}</button>)}
            </div>
            <label className="board-ai-field"><span>Предмет</span><select value={boardAiSubject} onChange={e=>{discardAiDraft();setBoardAiSubject(e.target.value)}}><option value="">Определить по теме</option>{LEKTRUS_SCHOOL_SUBJECTS.map(name=><option key={name} value={name}>{name}</option>)}</select></label>
            <label className="board-ai-field"><span>Тема или запрос</span><input value={boardAiTopic} onChange={e=>{discardAiDraft();setBoardAiTopic(e.target.value)}} placeholder={aiTopicPlaceholder(boardAiSubject)}/><small>Параметры, явно указанные в запросе (класс, предмет, формат, количество), имеют приоритет.</small></label>
            <div className="board-ai-options"><label><span>Уровень</span><select value={boardAiLevel} onChange={e=>{discardAiDraft();setBoardAiLevel(e.target.value as CurriculumAiLevel)}}><option value="easy">Базовый</option><option value="medium">Средний</option><option value="hard">Углублённый</option></select></label><label><span>Количество</span><select value={boardAiCount} onChange={e=>{discardAiDraft();setBoardAiCount(Number(e.target.value))}}>{Array.from({length:15},(_,index)=>index+1).map(count=><option key={count} value={count}>{count}</option>)}</select></label></div>
            {boardAiError&&!boardAiDraft&&<p role="alert" className="board-ai-draft-warning">{boardAiError}</p>}
            {boardAiGenerating?<div className="board-ai-empty" role="status"><Icon name="robot" size={30}/><b>Готовим черновик…</b><span>Генерация выполняется на устройстве.</span><button type="button" onClick={discardAiDraft}>Отменить</button></div>:boardAiDraft?<BoardAiDraftPreview draft={boardAiDraft} error={boardAiError} onEditItem={(index,value)=>editAiDraft("items",index,value)} onEditAnswer={(index,value)=>editAiDraft("answers",index,value)} onToggleAnswers={includeAnswers=>{setBoardAiError("");setBoardAiDraft(draft=>draft?{...draft,includeAnswers}:null)}} onInsert={insertBoardAi} onDiscard={discardAiDraft} disabled={!canEdit||!canCreateAssignments||boardAssistantBusy}/>:<div className="board-ai-empty"><Icon name="robot" size={30}/><b>Что подготовить?</b><span>Укажите тему, выберите формат и создайте черновик.</span></div>}
            <footer><button className="secondary" disabled={boardAiTopic.trim().length<2||boardAiGenerating||boardAssistantBusy} onClick={()=>void generateBoardAi()}>{boardAiDraft?"Сгенерировать заново":"Сгенерировать"}</button></footer>
            </>}
            </div>}</>}
          </section>
        </div>}
        <section
          ref={board}
          aria-label="Доска"
          className={`board board-bg-${visibleBoardBackground.mode} board-tool-${tool} ${space || rightPointerActive ? "board-hand-active" : ""} ${rightPointerActive ? "board-right-hand" : ""} ${panning ? "board-panning" : ""}`}
          style={{
            touchAction:"none",
            overscrollBehavior:"none",
            // Keep the solid color on the board; the repeating pattern is
            // a separate GPU-composited layer and never repaints per swipe.
            backgroundColor:backgroundAppearance.backgroundColor,
            backgroundImage:"none",
          } as CSSProperties}
          onPointerDownCapture={(e) => {
            const aiFocus=document.activeElement;if(aiFocus instanceof HTMLElement&&aiFocus.closest(".board-ai-panel"))aiFocus.blur();
            motion.begin();
            const target=e.target as HTMLElement;

            // A vertex belongs to its own deletion gesture; an empty portion
            // of a figure can instead open the full editor with two taps.
            if(e.pointerType==="touch"){
              geometryCanvasTouch.current=null;
              if(!e.isPrimary)lastGeometryCanvasTap.current=null;
              if(e.isPrimary&&tool==="select"&&!space&&!presentation&&!objectEditorOpen&&canEdit&&
                !target.closest(".graph-point, .graph-axis-control, button, [data-board-interactive]")&&
                target.closest(".graph-view")&&!pinchState.current){
                const objectId=target.closest<HTMLElement>("[data-object]")?.dataset.object;
                const candidate=objectId?itemsRef.current.find(it=>it.id===objectId):null;
                if(candidate?.kind==="graph"&&(candidate.graphPurpose==="geometry"||isCoordinatePointGraph(candidate)&&!!target.closest("svg"))&&!candidate.locked&&
                    !(structurallyLockedForStudent(candidate))&&activeBoardGeometryMode(candidate)==="move"){
                  geometryCanvasTouch.current={pointer:e.pointerId,id:candidate.id,x:e.clientX,y:e.clientY};
                }
              }
            }
            // A new pointer releases a stranded drag/capture. Only an actual
            // second finger in a live board gesture may keep the old pointer.
            if(gesture.current && (gesture.current.pointer===e.pointerId ||
              e.pointerType!=="touch" || e.isPrimary || touchPoints.current.size===0)){
              // Complete the previous move at its last valid position instead
              // of silently snapping the object or viewport backwards.
              end();
              if(eraserSession.current)cancelEraser();
              touchPoints.current.clear();
              consumedTouchIds.current.clear();
              pinchState.current=null;
              pinchSelectionSnapshot.current=null;
              setPanning(false);
            }
            // Selection toolbar and embedded controls are UI, not the canvas.
            // Previously pressing "Настроить" deselected the object in capture
            // phase, unmounting the button before its click could fire.
            const boardGestureHandle=target.closest(
              "[data-transform-handle],[data-group-transform-handle],[data-connector-endpoint],[data-group-selection-drag],[data-board-selection-grip]"
            );
            if(canEdit&&!boardGestureHandle&&target.closest(
              ".selection-toolbar-screen,button,input,select,textarea,[role='button'],[role='slider'],[data-board-interactive]"
            ))return;
            // Let a map in its own editing mode own its fingers, including
            // two-finger zoom. This capture phase fires BEFORE the atlas'
            // bubble handlers and otherwise starts a simultaneous board pinch.
            // Select at capture time because school widgets, PDF previews and
            // task controls can consume their own pointerdown events.
            // Preserve the atlas' dedicated edit mode and native form controls.
            if(canEdit&&(tool==="select"||tool==="hand"&&e.pointerType!=="touch")&&
              !space&&e.button===0&&!presentation&&!objectEditorOpen){
              if(!target.closest("[data-transform-handle],[data-group-transform-handle],[data-group-selection-drag],[data-board-selection-grip],[data-connector-endpoint]")){
                const hit=boardPointerHit(target,world(local(e.clientX,e.clientY)),e.pointerType);
                if(hit&&!selected.includes(hit.id)){
                  const family=familyIdsFor(hit);
                  setSelected(e.shiftKey?[...new Set([...selected,...family])]:family);
                }else if(!hit&&!e.shiftKey){
                  // An empty press deselects immediately, even if a nested
                  // widget would consume the bubble-phase pointer event.
                  setSelected([]);
                }
              }
            }
            const atlas=target.closest(".lektrus-atlas:not(.lektrus-atlas--board-selection)");
            const mapSurface=target.closest(".lektrus-atlas-map-box");
            if(canEdit&&atlas&&mapSurface){
              // An existing board pinch keeps both fingers even when the
              // second one happens to land on the embedded map.
              if(e.pointerType==="touch"&&touchPoints.current.size){
                touchStart(e);
                e.preventDefault();e.stopPropagation();
              }
              return;
            }
            // A viewer pans even when the gesture begins on an object.
            if(!canEdit&&!presentation&&(e.button===0||e.button===1||e.button===2)){
              if(e.pointerType==="touch"){touchStart(e);if(pinchState.current){e.preventDefault();e.stopPropagation();return;}}
              e.preventDefault();e.stopPropagation();
              if(gesture.current)return;
              const start=local(e.clientX,e.clientY);
              gesture.current={pointer:e.pointerId,mode:"pan",start,view,before:itemsRef.current,ids:[],path:[world(start)],additive:false};
              setPanning(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              return;
            }
            const atlasControl=target.closest(
              "button,input,select,textarea,a,[role='button'],[role='slider'],[contenteditable='true']");
            // Hand-mode atlas headers still pan the board. In select mode an
            // inert atlas header must move the ATLAS OBJECT itself, like every
            // other subject widget. The shared capture drag below handles it.
            if(atlas&&!atlasControl&&!presentation&&!space&&
              tool==="hand"&&e.button===0){
              if(e.pointerType==="touch"){
                touchStart(e);
                if(pinchState.current){e.preventDefault();e.stopPropagation();return;}
              }
              e.preventDefault();e.stopPropagation();
              if(gesture.current)end(true);
              const start=local(e.clientX,e.clientY);
              gesture.current={pointer:e.pointerId,mode:"pan",start,view,
                before:itemsRef.current,ids:[],path:[world(start)],additive:false};
              setPanning(true);
              board.current?.setPointerCapture(e.pointerId);
              return;
            }
            if(atlas&&atlasControl)return;
            // Board overlays contain real controls. Do not hijack taps,
            // focus, or the first finger of a pinch over those controls.
            const touchControl=(e.target as HTMLElement).closest(
              "button,input,select,textarea,[role='button'],[role='slider'],[contenteditable='true'],[data-board-interactive]"
            );
            const boardHandle=(e.target as HTMLElement).closest(
              "[data-transform-handle],[data-group-transform-handle],[data-connector-endpoint],[data-group-selection-drag],[data-board-selection-grip]"
            );
            if(touchControl && !boardHandle)return;
            if(e.pointerType==="touch"){touchStart(e);if(pinchState.current){e.preventDefault();e.stopPropagation();return;}}
            // When editing vertices, GraphView owns this gesture. The board may
            // still recognize a two-finger pinch, but must not start a competing
            // object drag or capture the first finger.
            const graphObject=target.closest<HTMLElement>("[data-object]");
            if(tool==="select"&&graphObject&&target.closest(".graph-view")&&
              (graphObject.dataset.object===graphPointEditId||
               boardGeometryMode?.id===graphObject.dataset.object)){
              return;
            }
            // The phone/tablet hand always pans with ONE finger, including
            // over selected objects. Desktop still uses RMB/space to pan.
            if (e.pointerType==="touch" && tool==="hand" && !pinchState.current) {
              e.preventDefault(); e.stopPropagation();
              if(gesture.current || eraserSession.current) return;
              const start=local(e.clientX,e.clientY);
              gesture.current={pointer:e.pointerId,mode:"pan",start,view,
                before:itemsRef.current,ids:[],path:[world(start)],additive:false};
              setPanning(true);
              e.currentTarget.setPointerCapture(e.pointerId);
              return;
            }
            if((tool==="pen"||tool==="marker")&&!space&&!rightPointerActive&&e.button===0)moveInkCursor(e.clientX,e.clientY,e.pointerType,e.target);
            // A held RMB is always temporary hand/pan, even while drawing.
            // Short click opens the custom menu only on release.
            if(e.button===2 && e.pointerType==="mouse" && !presentation){
              e.preventDefault();e.stopPropagation();
              if(gesture.current||eraserSession.current)return;
              const start=local(e.clientX,e.clientY);
              rightPress.current={pointer:e.pointerId,start,dragged:false,
                domId:(e.target as HTMLElement).closest<HTMLElement>("[data-object]")?.dataset.object};
              setContextMenu(null);
              setRightPointerActive(true);
              setPanning(true);
              if(eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden";
              gesture.current={pointer:e.pointerId,mode:"pan",start,view,
                before:itemsRef.current,ids:[],path:[world(start)],additive:false};
              e.currentTarget.setPointerCapture(e.pointerId);
              return;
            }
            // Every tool can create a board object with a teaching widget inside
            // it. On SELECT, its inert area MUST begin the same drag as an
            // ordinary shape, even if the widget stops bubbling (e.g. geo
            // matching, biology, syntax, coding or a full subject worksheet).
            // Active buttons/inputs and independent pan/zoom canvases are
            // excluded by the shared DOM classifier.
            if((tool==="select"||tool==="lasso")&&!presentation&&!space&&!objectEditorOpen&&
               e.button===0&&!pinchState.current&&!gesture.current&&canEdit){
              const dragSurface=boardObjectAtInertPointerTarget(target);
              const objectId=dragSurface?.dataset.object;
              const dragItem=objectId?itemsRef.current.find(item=>item.id===objectId):
                 !target.closest("[data-object]")?boardPointerHit(target,world(local(e.clientX,e.clientY)),e.pointerType):null;
              if(dragItem&&!dragItem.hidden&&canTransformBoardObject(dragItem)&&(tool==="select"||selected.includes(dragItem.id))){
                down(e);
                // down() updates the gesture ref imperatively. TypeScript
                // cannot infer that mutation after the !gesture.current guard.
                const started=gesture.current as Gesture|null;
                if(started?.pointer===e.pointerId&&started.mode==="drag"){
                  inertSurfaceDragPointer.current=e.pointerId;
                  // Do not let an inert widget's own generic pointerdown
                  // listener reset its task, or a bubble-phase board handler
                  // create a second gesture. No preventDefault: double-click
                  // and text-free mouse click selection continue to work.
                  e.stopPropagation();
                  syncSelectionCursor(e.target,e.pointerType);
                  return;
                }
              }
            }
            // Painting never selects or drags objects, including photos, PDF
            // viewers and selection handles. Start the existing stroke gesture
            // during capture, before any embedded component handles the event.
            if((tool==="pen"||tool==="marker") && !presentation && !space && e.button===0){
              if(!pinchState.current&&!consumedTouchIds.current.has(e.pointerId))down(e);
              e.stopPropagation();
              return;
            }
            if(tool!=="eraser"||presentation||e.button!==0)return;
            e.preventDefault();e.stopPropagation();
            if(!canEdit){setNotice("У вас доступ только для просмотра");return;}
            // Only ONE pointer owns an eraser stroke. A second finger starts
            // pinch navigation instead of replacing the first brush session.
            if(eraserSession.current||pinchState.current||touchPoints.current.size>1||
               consumedTouchIds.current.has(e.pointerId))return;
            if(gesture.current)end(true);
            const screen=local(e.clientX,e.clientY);
            const p=world(screen);
            eraserSession.current={id:createId(),pointer:e.pointerId,last:p,weight:eraserSize/view.zoom,path:[p],mode:eraserMode,before:itemsRef.current,changed:false};
            lastInkGesture.current="erase:"+eraserSession.current.id;
            inkLastCheckpoint.current=0;
            inkLastBackup.current=Date.now();
            setSelected([]);
            paintDurableEraser();
            setLiveEraserCursor(screen.x,screen.y,e.pointerType,true);
            board.current?.setPointerCapture(e.pointerId);
          }}
          onPointerMoveCapture={(e) => {
            if(!touchPoints.current.has(e.pointerId)&&e.pointerType==="touch")return;
            if(e.pointerType==="touch"&&touchMove(e)){e.preventDefault();e.stopPropagation();return;}
            if(inertSurfaceDragPointer.current===e.pointerId){
              // Capture sees events even when a nested SVG/editor calls
              // stopPropagation on pointermove. Its bubble handler must not
              // apply a second movement for the same sample.
              if(gesture.current?.pointer===e.pointerId){
                moveObjectFrame(e);
                // This gesture is owned by the BOARD now, not the widget.
                // Avoid moving an inner model or triggering its hover actions.
                e.stopPropagation();
              }
            }
            if(tool==="select")syncSelectionCursor(e.target,e.pointerType);
            if(tool==="pen"||tool==="marker")moveInkCursor(e.clientX,e.clientY,e.pointerType,e.target);
            if(rightPress.current?.pointer===e.pointerId){
              const p=local(e.clientX,e.clientY),start=rightPress.current.start;
              if(Math.hypot(p.x-start.x,p.y-start.y)>5)rightPress.current.dragged=true;
            }
            const g=eraserSession.current;
            if(!g){
              // Eraser hover used to return from the bubble handler before
              // publishing presence. Capture also sees moves over widgets
              // that stop propagation. Keep camera navigation on its fast path.
              if(tool==="eraser"&&!pinchState.current&&!consumedTouchIds.current.has(e.pointerId)&&
                 !gesture.current&&e.pointerType!=="touch"){
                const screen=local(e.clientX,e.clientY);
                const p=world(screen);
                if(!adminHidden)cursorChannel.current?.sendCursor(p.x,p.y);
                setLiveEraserCursor(screen.x,screen.y,e.pointerType);
              }
              return;
            }
            if(g.pointer!==e.pointerId)return;
            e.preventDefault();e.stopPropagation();
            const screen=local(e.clientX,e.clientY);
            const p=world(screen);
            const samples=e.nativeEvent.getCoalescedEvents?.()??[];
            const rect=board.current?.getBoundingClientRect();
            if(rect)for(const sample of samples)recordEraserPoint(world({x:sample.clientX-rect.left,y:sample.clientY-rect.top}));
            if(!adminHidden)motion.send(p,3);
            recordEraserPoint(p);
            setLiveEraserCursor(screen.x,screen.y,e.pointerType,true);
          }}
          onPointerUpCapture={(e) => {
            if(tool==="select"&&e.pointerType!=="touch")applyBoardSelectionCursor(board.current,"idle");
            if(inertSurfaceDragPointer.current===e.pointerId){
              inertSurfaceDragPointer.current=null;
              // Embedded widgets may stop the UP event too. Finalize in
              // capture before they can interrupt it, with one undo step.
              if(gesture.current?.pointer===e.pointerId){move(e);end();e.stopPropagation();}
            }
            const canvasTap=geometryCanvasTouch.current;
            if(canvasTap?.pointer===e.pointerId){
              geometryCanvasTouch.current=null;
              if(e.pointerType==="touch"&&!pinchState.current&&touchPoints.current.size<=1&&
                  Math.hypot(e.clientX-canvasTap.x,e.clientY-canvasTap.y)<15){
                const previous=lastGeometryCanvasTap.current,clock=captureTouchTapClock(e);
                lastGeometryCanvasTap.current={id:canvasTap.id,x:e.clientX,y:e.clientY,clock};
                if(previous?.id===canvasTap.id&&touchTapWithin(previous.clock,clock,420)&&
                  Math.hypot(previous.x-e.clientX,previous.y-e.clientY)<27){
                  lastGeometryCanvasTap.current=null;
                  const target=itemsRef.current.find(it=>it.id===canvasTap.id);
                  if(target&&isCoordinatePointGraph(target)&&!target.locked&&canEdit&&!structurallyLockedForStudent(target)){
                    const element=Array.from(board.current?.querySelectorAll<HTMLElement>(".board-object[data-object]")??[]).find(el=>el.dataset.object===target.id);
                    const svg=element?.querySelector<SVGSVGElement>(".graph-view > svg");
                    const point=svg?planePointFromClient(target,svg,{x:e.clientX,y:e.clientY}):null;
                    if(point){
                      if(gesture.current?.pointer===e.pointerId){move(e);end();}
                      touchEnd(e);
                      e.preventDefault();e.stopPropagation();
                      coordinateDoubleTapUntil.current=Date.now()+650;
                      addCoordinatePlanePoint(target.id,point.x,point.y);
                      return;
                    }
                  }
                  if(target?.kind==="graph"&&target.graphPurpose==="geometry"&&!target.locked&&canEdit){
                    if(gesture.current?.pointer===e.pointerId){move(e);end();}
                    touchEnd(e);
                    e.preventDefault();e.stopPropagation();
                    setSelected([target.id]);openGraphEditor(target);
                    return;
                  }
                }
              }else lastGeometryCanvasTap.current=null;
            }
            // Always retire the touch in capture phase. Some embedded objects
            // stop propagation, so relying on the board's bubble pointerup
            // leaves phantom fingers and makes every later touch a false pinch.
            if(e.pointerType==="touch"){
              const consumed=touchEnd(e);
              if(consumed){e.preventDefault();e.stopPropagation();return;}
            }
            // Complete touch drags here, before an embedded object can swallow
            // the bubble-phase pointerup and leave a captured transform alive.
            if(e.pointerType==="touch"&&gesture.current?.pointer===e.pointerId){
              move(e);end();
              return;
            }
            const right=rightPress.current;
            if(right?.pointer===e.pointerId){
              e.preventDefault();e.stopPropagation();
              const p=local(e.clientX,e.clientY);
              const dragged=right.dragged||Math.hypot(p.x-right.start.x,p.y-right.start.y)>5;
              // The pan was a pure view movement, not a modification to board data.
              move(e);
              end();
              rightPress.current=null;
              setRightPointerActive(false);
              if(!dragged)openBoardContextMenu(e.clientX,e.clientY,right.domId);
              return;
            }
            const g=eraserSession.current;
            if(!g||g.pointer!==e.pointerId)return;
            e.preventDefault();e.stopPropagation();
            const screen=local(e.clientX,e.clientY);
            const p=world(screen);
            finishEraser(p);
            if(e.pointerType==="touch"&&eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden";
            if(board.current?.hasPointerCapture(e.pointerId))board.current.releasePointerCapture(e.pointerId);
          }}
          onPointerCancelCapture={(e) => {
            if(tool==="select")applyBoardSelectionCursor(board.current,"idle");
            if(inertSurfaceDragPointer.current===e.pointerId){
              inertSurfaceDragPointer.current=null;
              if(gesture.current?.pointer===e.pointerId){end(true);e.stopPropagation();}
            }
            if(e.pointerType==="touch"){
              const consumed=touchEnd(e);
              if(consumed){e.preventDefault();e.stopPropagation();return;}
              if(gesture.current?.pointer===e.pointerId){end(true);return;}
            }
            if(rightPress.current?.pointer===e.pointerId){
              rightPress.current=null;
              setRightPointerActive(false);
              end(true);
              return;
            }
            if(eraserSession.current?.pointer!==e.pointerId)return;
            e.preventDefault();e.stopPropagation();
            // Pointer cancellation (e.g. a second finger) is not an erase.
            cancelEraser();
            if(eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden";
          }}
          onClickCapture={(e)=>{
            if(!canEdit&&!presentation){e.preventDefault();e.stopPropagation();return;}
            if(tool==="eraser"&&!(e.target as HTMLElement).closest("button,input,select,textarea,[data-board-interactive]")){
              e.preventDefault();e.stopPropagation();return;
            }
            // A synthetic click following pinch should not open an object editor,
            // but actual toolbar and embedded button taps must still work.
            if((e.target as HTMLElement).closest("button,input,select,textarea,[role='button'],[role='slider'],[data-board-interactive]"))return;
            if(Date.now()<suppressTouchClickUntil.current){e.preventDefault();e.stopPropagation();}
          }}
          onPointerDown={(e) => {
            const target=e.target as HTMLElement;
            // Resize/rotate/connector handles are real buttons. These are
            // board gestures, not interface controls, and must reach down().
            const transformHandle=target.closest("[data-transform-handle],[data-group-transform-handle],[data-connector-endpoint],[data-group-selection-drag],[data-board-selection-grip]");
            if(!transformHandle&&target.closest("button,input,select,textarea,[role='button'],[role='slider'],[contenteditable='true'],[data-board-interactive]"))return;
            if(tool==="eraser")return; if(pinchState.current||consumedTouchIds.current.has(e.pointerId))return; if (presentation) { const point = local(e.clientX, e.clientY); if (presentationLaser) setPresentationLaserPos(point); if (presentationSpotlight) setPresentationSpotlightPos(point); return; } down(e); if(tool==="select")syncSelectionCursor(e.target,e.pointerType); }}
          onPointerMove={(e) => {
            if(inertSurfaceDragPointer.current===e.pointerId)return;
            if(eraserSession.current||pinchState.current||consumedTouchIds.current.has(e.pointerId))return;
            const activeGesture=gesture.current;
            // Navigation uses cached board bounds and CSS transforms. It does
            // not need live cursor broadcasts, a second geometry lookup or
            // calculations of world coordinates for every pointer sample.
            if(activeGesture?.mode==="pan"||(activeGesture?.mode==="hand-smart"&&activeGesture.dragging&&!activeGesture.handMoveSelection)){
              move(e);
              return;
            }
            if(tool==="eraser")return; // hover/erase presence is handled in capture
            const localPoint=local(e.clientX,e.clientY);
            const worldPoint=world(localPoint);
            if(!adminHidden&&activeGesture?.mode!=="draw"&&!motion.send(worldPoint))cursorChannel.current?.sendCursor(worldPoint.x,worldPoint.y);
            if(presentation){if(presentationLaser)setPresentationLaserPos(localPoint);if(presentationSpotlight)setPresentationSpotlightPos(localPoint);}
            moveObjectFrame(e);
            if(tool==="select")syncSelectionCursor(e.target,e.pointerType);
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            // Mouse RMB is handled on pointerup. Prevent the native menu from
            // appearing during a drag or reopening after release.
            if(e.nativeEvent.button!==2&&tool==="select"&&!gesture.current&&!eraserSession.current&&!pinchState.current){
              openBoardContextMenu(e.clientX,e.clientY,
                (e.target as HTMLElement).closest<HTMLElement>("[data-object]")?.dataset.object);
            }
          }}
          onDragOver={(e) => {
            if(!canEdit){e.preventDefault();e.dataTransfer.dropEffect="none";return;}
            if (Array.from(e.dataTransfer.types).includes("Files")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
            }
          }}
          onDrop={async (e) => {
            if(!canEdit){e.preventDefault();return;}
            const files = Array.from(e.dataTransfer.files) as File[];
            if (!files.length) return;
            e.preventDefault();
            const position = world(local(e.clientX, e.clientY));
            try {
              let added = 0;
              for (const file of files.slice(0, 12)) {
                const isSupported = file.type.startsWith("image/") || file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf");
                if (!isSupported) continue;
                await addMediaFile(file, position, added * 24);
                added++;
              }
              setNotice(added ? `Добавлено файлов перетаскиванием: ${added}` : "Перетащите изображение или PDF");
            } catch (error) {
              setNotice(error instanceof Error ? error.message : "Не удалось добавить файл");
            }
          }}
          onPointerEnter={(e) => { if(tool==="pen"||tool==="marker")moveInkCursor(e.clientX,e.clientY,e.pointerType,e.target); if (tool === "eraser") { const p=local(e.clientX,e.clientY);setLiveEraserCursor(p.x,p.y,e.pointerType); } if(tool==="select")syncSelectionCursor(e.target,e.pointerType); }}
          onPointerLeave={() => { if(inkCursorElement.current)inkCursorElement.current.style.visibility="hidden"; board.current?.classList.remove("board-ink-cursor-visible"); if(!eraserSession.current && eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden"; if(tool==="select")applyBoardSelectionCursor(board.current,"idle"); }}
          onPointerUp={(e) => {
            if(e.pointerType==="touch"&&touchEnd(e))return;
            if (e.pointerId === gesture.current?.pointer) {
              move(e);
              end();
            }
          }}
          onPointerCancel={(e) => { if(inertSurfaceDragPointer.current===e.pointerId)inertSurfaceDragPointer.current=null; if(tool==="select")applyBoardSelectionCursor(board.current,"idle"); if(e.pointerType==="touch"&&touchEnd(e))return; if(rightPress.current?.pointer===e.pointerId){rightPress.current=null;setRightPointerActive(false)} if(gesture.current?.pointer===e.pointerId)end(true); }}
          onLostPointerCapture={(e) => {
            if(inertSurfaceDragPointer.current===e.pointerId)inertSurfaceDragPointer.current=null;
            if(tool==="select")applyBoardSelectionCursor(board.current,"idle");
            // Releasing a previous object's capture must not cancel a NEW
            // gesture. Only the owner of the lost capture can be cleared.
            if(eraserSession.current?.pointer===e.pointerId){
              cancelEraser();
            }
            if(e.pointerType==="touch"&&eraserCursorElement.current)eraserCursorElement.current.style.visibility="hidden";
            if(gesture.current?.pointer===e.pointerId)end(true);
            if(e.pointerType==="touch"&&!consumedTouchIds.current.has(e.pointerId)&&!pinchState.current)touchEnd(e);
          }}
        >
          {showAdminControls && (showInkDiagnostics || showBoardDiagnostics || showPerformanceDiagnostics) && <div style={{position:"absolute",right:12,top:12,zIndex:2400,background:"rgba(20,23,33,.85)",color:"#fff",padding:"7px 10px",borderRadius:8,fontSize:11,pointerEvents:"none",maxWidth:"min(90vw,480px)"}}>
            {showInkDiagnostics && <div>Штрихи: <span ref={attachInkDiagnostics}/></div>}
            {showBoardDiagnostics && <div>Соединение: {realtimeStatus} · курсоров: <RemoteCursorCount store={remoteCursorStore}/> · участников: {visiblePresenceUsers.length} · версия: {remoteVersion.current ?? "нет"}</div>}
            {showPerformanceDiagnostics && <div>Объектов: {items.length} · штрихов: {drawingCount} · масштаб: {Math.round(view.zoom*100)}% · rAF FPS: <span ref={diagnosticFps}>…</span></div>}
          </div>}
          <div
            ref={fastPanBackground}
            className="board-background-pattern-layer"
            aria-hidden="true"
            style={{
              backgroundImage:backgroundAppearance.backgroundImage,
              backgroundSize:`${24*view.zoom}px ${24*view.zoom}px`,
              backgroundPosition:`${view.x+256}px ${view.y+256}px`,
            }}
          />
          {/* Separate edit handles stay interactive but share the camera's
              per-frame transform; only React position updates wait for release. */}
          <div ref={setInstrumentViewportHost}
            className="geometry-instrument-viewport-layer" aria-label="Измерительные инструменты" />
          <div ref={fastPanOverlay} className="remote-cursors-layer" aria-hidden="true" style={{transformOrigin:"0 0"}}>
            {motion.online&&<canvas ref={motion.canvas} width={256} height={256} style={{position:"absolute",left:0,top:0,pointerEvents:"none"}}/>}
            <RemoteCursorOverlay store={remoteCursorStore} x={view.x} y={view.y} zoom={view.zoom} colors={presenceColors} ownerId={boardSummary.ownerId}/>
          </div>
          <div
            ref={fastPanWorld}
            className="world"
            style={{
              transform: boardWorldTransform(view),
            }}
          >
            {tool==="select" && !committedDisplayItems.length && canEdit && (true) && (
              <div className="welcome-card">
                <div className="welcome-badge">Пустая доска</div>
                <h1>С чего начнём?</h1>
                <p>Выберите действие. Остальные инструменты всегда доступны слева.</p>
                <div className="welcome-actions">
                  <button onClick={(e)=>{e.stopPropagation();setTool("pen")}}><Icon name="pen" size={18}/><span><b>Рисовать</b><small>Карандаш и маркер</small></span></button>
                  <button onClick={(e)=>{e.stopPropagation();setTool("text")}}><Icon name="text" size={18}/><span><b>Добавить текст</b><small>Текст или стикер</small></span></button>
                  <button onClick={(e)=>{e.stopPropagation();setTool("shape")}}><Icon name="shape" size={18}/><span><b>Фигура</b><small>Схемы и стрелки</small></span></button>
                  <button onClick={(e)=>{e.stopPropagation();mediaInput.current?.click()}}><Icon name="media" size={18}/><span><b>Загрузить</b><small>Фото или PDF</small></span></button>
                </div>
                <div className="welcome-tip">Наведите курсор на инструмент, чтобы увидеть горячую клавишу.</div>
              </div>
            )}
            <svg className="comment-links-world" aria-hidden="true">
              {linkedComments.map((comment) => {
                const target = comment.commentTargetId ? itemById.get(comment.commentTargetId) : undefined;
                if (target?.hidden) return null;
                if (!target) return null;
                const sx = comment.x + Math.min(18, comment.width / 2), sy = comment.y + comment.height / 2;
                const ex = target.x + target.width / 2, ey = target.y + target.height / 2;
                return <g key={`comment-link-${comment.id}`}><line x1={sx} y1={sy} x2={ex} y2={ey} /><circle cx={ex} cy={ey} r={4} /></g>;
              })}
            </svg>
            {renderEntries.map((entry) => {
              if (entry.kind === "ink") return (
                <ViewerInkLayer key={entry.key} strokes={entry.strokes} bounds={entry.bounds}
                  view={view} viewport={boardViewportSize} maxPixels={rasterBudgets.get(entry.key)} pixelRatio={rasterDpr} onPaintWork={selfhostMode?reportInkRasterWork:undefined} />
              );
              // Collaborative editor previews may contain OLD geometry. Never let a
              // delayed preview put a dragged/resized object back on screen.
              const locallyHeld=gesture.current?.ids.includes(entry.item.id);
              const live=remoteLiveItems[entry.item.id];
              const pose=locallyHeld?undefined:remoteObjectPoses[entry.item.id];
              const base=boardLiveContent(entry.item,locallyHeld?undefined:live);
              const posed=pose?{...base,x:pose.x,y:pose.y,width:pose.width,
                height:pose.height,rotation:pose.rotation,
                ...(base.kind==="connector"?{
                  connectorStart:pose.connectorStart??base.connectorStart,
                  connectorEnd:pose.connectorEnd??base.connectorEnd
                }:{}),
              }:base;
              const item=pose&&base.kind==="sticky"?resizeStickerInk(base,posed,true):posed;
              return (
              <div
                data-object={item.id}
                key={item.id}
                inert={!!committedProjection&&!locallyHeld&&editing!==entry.item.id&&itemById.get(entry.item.id)!==entry.item}
                className={`board-object object-${item.kind} ${selectedIds.has(item.id) ? "selected" : ""} ${item.locked ? "locked" : ""} ${item.kind==="image"&&imageCropEditorId===item.id?"image-crop-editing":""}`}
                data-subject-tone={subjectToneForItem(item)}
                style={{
                  // Keep the durable position as the layout origin.
                  // A peer's intermediate translation stays on the compositor,
                  // avoiding layout/reflow for each network frame. When the
                  // durable revision arrives, left and the inverse translation
                  // change together, so the object never snaps back.
                  left: pose?base.x:item.x,
                  top: pose?base.y:item.y,
                  transition:pose?"left 42ms linear, top 42ms linear, width 42ms linear, height 42ms linear, transform 42ms linear":undefined,
                  width: item.width,
                  height: item.height,
                  transform: pose
                    ? `translate3d(${item.x-base.x}px,${item.y-base.y}px,0) rotate(${item.rotation??0}deg)`
                    : item.rotation ? `rotate(${item.rotation}deg)` : undefined,
                  borderColor: item.kind === "frame" ? (item.color ?? "#8b8f9a") : undefined,
                  background: item.points
                    ? "transparent"
                    : item.kind === "sticky"
                      ? (item.color ?? "#fff3a6")
                      : item.kind === "frame" || item.kind === "connector" || item.kind === "comment" || item.kind === "cover"
                        ? "transparent"
                        : "#fff",
                }}
                onDoubleClick={(event) => {
                  if(isCoordinatePointGraph(item))return;
                  if(item.kind==="graph"&&item.graphPurpose==="geometry"&&
                     (event.target as Element).closest?.(".graph-point"))return;
                  if(scienceEditorItem?.id===item.id&&item.graphFigureId?.startsWith("chem-formula-"))return;
                  if (!canEdit || (structurallyLockedForStudent(item)&&item.graphFigureId!=="contour-atlas")) return;
                  const remoteEditor = remoteEditorFor(item.id);
                  if (remoteEditor&&!((item.kind==="graph"&&item.graphPurpose==="geometry")||
            item.graphFigureId==="contour-atlas"||isMotionGraph(item.graphFigureId))) {
                    setNotice(`${remoteEditor.name} уже редактирует этот объект`);
                    return;
                  }
                  if (
                    tool === "select" &&
                    !space &&
                    !item.locked &&
                    (item.kind === "text" || item.kind === "frame" || item.kind === "comment")
                  ) {
                    startEdit(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "formula") {
                    setSelected([item.id]);
                    openFormulaEditor(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "table") {
                    openTableEditor(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "checklist") {
                    setSelected([item.id]);
                    openChecklistEditor(item);
                  } else if ((tool === "select" || tool==="hand") && !space && item.kind==="graph" && item.graphFigureId==="contour-atlas") {
                    setSelected([item.id]);setSchoolEditorItem(markDetachedEditor(item));
} else if (tool === "select" && !space && !item.locked && item.kind === "graph") {
                    setSelected([item.id]);
                    // Existing subject editors belong to collaborative pupils too.
                    // Do not require an undocumented geometry-only double-click.
                    openGraphEditor(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "fraction"&&canEditFractionDefinition(item)) { setSelected([item.id]); openFractionEditor(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "quiz") {
                    setSelected([item.id]);
                    openQuizEditor(item);
                  } else if (tool === "select" && !space && !item.locked && item.kind === "flashcard") {
                    setSelected([item.id]);
                    openFlashcardEditor(item);
                  } else if ((tool === "select" || tool === "hand") && !space && item.kind === "image" && canCropImage(item)) {
                    setSelected([item.id]);
                    setImageCropEditorId(item.id);
                  }
                }}
              >
                {remoteSelectorsFor(item.id).slice(0, 3).map((remote, indexValue) => <div
                  key={remote.userId}
                  className={`remote-selection-outline ${remote.editingId === item.id ? "editing" : ""}`}
                  style={{ inset: -3 - indexValue * 3 }}
                  aria-hidden="true"
                >
                  <span>{remote.name}{remote.editingId === item.id ? " · редактирует" : ""}</span>
                </div>)}
                {item.points && <Ink item={item} />}
                {item.kind === "shape" && <Shape type={item.shapeType} color={item.color}/>}
                {item.kind === "connector" && <Connector item={item}/>}
                {(item.kind === "image" || item.kind === "pdf") && <Media
                  item={item} boardId={boardSummary.id} rollbackAsset={(rollbackEditor?.readAsset)}
                  selected={selectedIds.has(item.id)}
                  autoFitEnabled={canCropImage(item)&&imageCropEditorId!==item.id}
                  canAutoFitNow={(undefined)}
                  onAutoFit={autoFitExistingImage}
                />}
                {item.kind === "image" && imageCropEditorId === item.id && canCropImage(item) && <InlineImageCrop
                  item={item} boardId={boardSummary.id} rollbackAsset={(rollbackEditor?.readAsset)}
                  registerApply={apply=>{imageCropApplyRef.current=apply}}
                  onApply={async(crop,origin)=>{
                    const current=itemsRef.current.find(candidate=>candidate.id===item.id&&candidate.kind==="image");
                    if(!current||!canCropImage(current)){setImageCropEditorId(null);return;}
                    {
                      if(!membershipCanSend()||boardResumePendingRef.current){setNotice("Сохранение обрезки сейчас недоступно");return;}
                      if(current.assetId!==origin.assetId){
                        setImageCropEditorId(null);setNotice("Исходное изображение заменено. Откройте обрезку заново.");return;
                      }
                      if((["x","y","width","height"] as const).every(k=>Math.abs(origin.crop[k]-crop[k])<.00001)){
                        // A peer may have cropped the same image while this
                        // form was open. Do not restore an untouched draft.
                        setImageCropEditorId(null);setSelected([current.id]);return;
                      }
                    }
                    const previous=current.imageCrop??{x:0,y:0,width:1,height:1};
                    const same=([ "x","y","width","height"] as const).every(k=>Math.abs(previous[k]-crop[k])<.00001);
                    if(!same){
                      const framed=placeImageCrop(current,crop);
                      // Non-destructive: assetId stays unchanged and the crop
                      // remains editable after reopening the same board.
                      commit(itemsRef.current.map(candidate=>candidate.id===current.id?
                        {...candidate,...framed}:candidate));
                      {
                        const applied=itemsRef.current.find(candidate=>candidate.id===current.id);
                        if(!applied||applied.assetId!==origin.assetId||
                           !(["x","y","width","height"] as const).every(k=>applied.imageCrop?.[k]===crop[k])){
                          setNotice("Обрезка не принята локально. Повторите сохранение.");return;
                        }
                      }
                    }
                    setImageCropEditorId(null);
                    setSelected([current.id]);
                    if((!same))setNotice("Обрезка изменена · оригинал сохранён");
                  }}/>}
                {item.kind === "linkmedia" && <LinkMediaPlayer item={item}/>}
                {item.kind === "frame" && editing !== item.id && <BoardFrameTitle item={item}/>}
                {item.kind === "comment" && editing !== item.id && <CommentCard item={item} />}
                {item.kind === "table" && <TableView item={item} />}
                {item.kind === "formula" && <FormulaView text={item.text} fontSize={item.fontSize ?? 28} color={item.color ?? "#20242c"} />}
                {item.kind === "fraction" && <LektrusFractionView item={item} />}
                {item.kind==="graph"&&isSubjectBoard(item)&&<LektrusSubjectBoardView item={item}
                  onRequestHeight={canEdit&&!item.locked?
                    height=>growSubjectBoard(item.id,height):undefined}
                  onAction={canEdit&&roleCapabilities.canUseTeacherTools&&!item.locked&&!presentation?
                    (mode,entryId)=>openSubjectBoardEntry(item,mode,entryId):undefined}
                  onAnswerChange={canEdit&&!item.locked&&!presentation?
                    (entryId,answer)=>patchSubjectBoardEntry(item.id,entryId,{answer},false,item.subjectBoardEntries?.find(entry=>entry.id===entryId)):undefined}
                  onReveal={canEdit&&roleCapabilities.canUseTeacherTools&&!item.locked&&!presentation?
                    entryId=>{const entry=item.subjectBoardEntries?.find(value=>value.id===entryId);
                      if(entry)patchSubjectBoardEntry(item.id,entryId,{revealed:!entry.revealed},true,entry);}:undefined}
                  onMove={canEdit&&roleCapabilities.canUseTeacherTools&&!item.locked&&!presentation?
                    (entryId,direction)=>moveSubjectBoardEntry(item.id,entryId,direction):undefined}
                  onEditSolution={canEdit&&!item.locked&&!presentation?
                    entryId=>openSubjectBoardSolution(item.id,entryId):undefined}
                  onWorkedSolutionChange={canEdit&&!item.locked&&!presentation?
                    (entryId,solution)=>patchSubjectBoardEntry(item.id,entryId,{workedSolution:solution},false,item.subjectBoardEntries?.find(entry=>entry.id===entryId)):undefined}
                  onActivityAnswer={canEdit&&!item.locked&&!presentation?
                    (entryId,response)=>patchSubjectBoardEntry(item.id,entryId,{activityResponse:response},false,item.subjectBoardEntries?.find(entry=>entry.id===entryId)):undefined}
                  onRussianWorkChange={canEdit&&!item.locked&&!presentation?
                    (entryId,work)=>patchSubjectBoardEntry(item.id,entryId,{russianWork:work},false,item.subjectBoardEntries?.find(entry=>entry.id===entryId)):undefined}/>}
                {item.kind==="graph"&&
                 (item.subjectBoardStandalone===true&&item.graphFigureId==="subject-board-chemistry"||
                  item.graphFigureId?.startsWith("chem-formula-"))&&
                 canEdit&&roleCapabilities.canUseTeacherTools&&!item.locked&&!presentation&&
                 <LektrusChemistryCollectionAction
                  destinations={items.filter(value=>value.graphFigureId==="subject-board-chemistry"&&
                   !value.subjectBoardStandalone&&!value.locked&&value.id!==item.id)
                   .map((value,index)=>({id:value.id,title:
                     (value.text||"Химическая доска")+" · "+(index+1)}))}
                  onCollect={destinationId=>collectChemistryObject(item.id,destinationId)}/>}
                {item.kind === "graph" && !isSubjectBoard(item) && <GraphView item={item} studentMode={isStudent}
                  onLabBenchChange={canEdit&&!item.locked&&!presentation&&!space&&
                    // Only the full-screen editor advances this laboratory
                    // while it is open; the background preview is read-only.
                    scienceEditorItem?.id!==item.id&&
                    !selectionLocked&&!structurallyLockedForStudent(item)&&
                    item.graphFigureId==="chem-experiment-free"&&!!item.scienceLabBench&&tool==="select"?
                    (nextBench,simulationOnly=false)=>{
                      const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                      if(!canEdit||!latest||latest.locked||latest.graphFigureId!=="chem-experiment-free"||
                         !latest.scienceLabBench||structurallyLockedForStudent(latest))return;
                      if(simulationOnly&&readLabBench(item).tableEpoch!==readLabBench(latest).tableEpoch)return;
                      const merged=mergeLabBench(readLabBench(item),nextBench,readLabBench(latest));
                      const updated={...latest,scienceLabBench:merged};
                      if(JSON.stringify(merged)===JSON.stringify(latest.scienceLabBench))return;
                      if(!pendingEditorBases.current.has(latest.id))pendingEditorBases.current.set(latest.id,latest);
                      commit(itemsRef.current.map(v=>v.id===latest.id?updated:v),
                        {labSimulation:simulationOnly,publishLiveEdits:false});
                      workChannel.current?.publishEdit(latest.id,labLiveEditorDiff(latest,updated));
                    }:undefined}
                  physicalPreviews={undefined}
                  onPhysicalPartMove={!presentation&&!item.locked&&!space&&!selectionLocked&&
                   canEdit&&!structurallyLockedForStudent(item)&&tool==="select"&&
                   !!(item.scienceMechanics||item.scienceOptics||item.scienceCircuit)
                   ?(target,position)=>{
                     const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                     if(!latest||latest.locked)return;
                     const changed=movePhysicalPart(latest,target,position.x,position.y);
                     if(changed===latest)return;

                     if(!pendingEditorBases.current.has(latest.id))pendingEditorBases.current.set(latest.id,latest);
                     commit(itemsRef.current.map(candidate=>candidate.id===latest.id?changed:candidate) ,{publishLiveEdits:false});
                     workChannel.current?.publishEdit(latest.id,editorDiff(latest,changed));
                   }:undefined}
                  onPhysicalPartPreview={(!presentation)&&!item.locked&&!space&&canEdit&&
                    !structurallyLockedForStudent(item)&&tool==="select"
                    ?(target,position)=>{
                      const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                      if(!latest||latest.locked)return;
                      const preview=movePhysicalPart(latest,target,position.x,position.y);
                      if(preview!==latest)workChannel.current?.publishEdit(latest.id,editorDiff(latest,preview));
                    }:undefined}
                  onMatchingSize={!isStudent&&canEdit&&!item.locked&&!presentation&&
                   item.graphFigureId==="geo-matching"?(width,height)=>{
                    const current=itemsRef.current.find(entry=>entry.id===item.id);
                    if(!canEdit||!current||current.locked||current.graphFigureId!=="geo-matching"||
                       current.schoolDiagram?.kind!=="geo-training"||current.schoolDiagram.exercise!=="matching")return;
                    const w=Math.round(width),h=Math.round(height);
                    if(!Number.isFinite(w)||!Number.isFinite(h)||w<300||w>1200||h<200||h>2200||
                       current.width===w&&current.height===h)return;
                    commit(itemsRef.current.map(entry=>entry.id===item.id?{...entry,width:w,height:h}:entry));
                   }:undefined}
                  onOpenEditor={canOpenGraphContentEditor(item)&&item.graphPurpose==="geometry"&&selectedIds.has(item.id)&&canEdit&&!item.locked&&!selectionLocked&&!structurallyLockedForStudent(item)&&tool==="select"&&!presentation
                    ?()=>{setGraphPointEditId(null);openGraphEditor(item)}:
                    (item.graphFigureId==="chem-experiment-free"||(item.graphFigureId?.startsWith("physics-")||!!item.scienceMechanics||!!item.scienceOptics||!!item.scienceCircuit))&&
                    (selectedIds.has(item.id)||item.graphFigureId==="chem-experiment-free")&&canEdit&&!item.locked&&!selectionLocked&&!structurallyLockedForStudent(item)&&tool==="select"&&!space&&!presentation
                    ?()=>{setGraphPointEditId(null);openGraphEditor(item)}:undefined}
                  constructionActive={boardGeometryMode?.id===item.id}
                  onToggleConstruction={item.graphPurpose==="geometry"&&selectedIds.has(item.id)&&canEdit&&!item.locked&&!selectionLocked&&!structurallyLockedForStudent(item)&&tool==="select"&&!presentation&&!isSolidFigure(item.graphFigureId)&&!isSchoolDiagramId(item.graphFigureId)&&!item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("chem-")
                    ?()=>{if(boardGeometryMode?.id===item.id){setBoardGeometryMode(null);setBoardGeometryError("")}else changeBoardGeometryMode(item,"move")}:undefined}
                  onPointMoveEnd={isCoordinatePointGraph(item)&&tool==="select"&&!presentation&&!space&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)?(index,x,y)=>{
                    const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                    if(!latest||latest.locked||!isCoordinatePointGraph(latest)||structurallyLockedForStudent(latest))return;
                    const points=latest.graphPoints??[],target=resolveCoordinatePointIndex(points,item.graphPoints??[],index);
                    if(target<0)return;
                    commit(itemsRef.current.map(candidate=>candidate.id===latest.id?{...latest,graphPoints:points.map((point,i)=>i===target?{...point,x,y:latest.graphPurpose==="number-line"?0:y}:point)}:candidate));
                    setSelected([item.id]);
                  }:boardGeometryMode?.id===item.id&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)&&item.graphPurpose==="geometry"&&!isSolidFigure(item.graphFigureId)&&!item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("chem-")&&!isSchoolDiagramId(item.graphFigureId)&&activeBoardGeometryMode(item)==="move"?(index,x,y)=>{
                    commit(itemsRef.current.map(candidate=>{
                      if(candidate.id!==item.id)return candidate;
                      const moved=moveGeometryVertex({
                        points:candidate.graphPoints??[],constraints:candidate.graphConstraints??[],
                        xMin:candidate.graphXMin,xMax:candidate.graphXMax,
                        yMin:candidate.graphYMin,yMax:candidate.graphYMax
                      },index,x,y);
                      return moved.points===candidate.graphPoints?candidate:{...candidate,graphPoints:moved.points};
                    }));
                    setSelected([item.id]);
                  }:selectedIds.has(item.id)&&tool==="select"&&!presentation&&
                    !item.locked&&canEdit&&!structurallyLockedForStudent(item)&&
                    ["physics-motion","physics-speed","physics-accelerated-speed",
                     "physics-acceleration","physics-braking","physics-rest"].includes(item.graphFigureId??"")
                    ?(index,x,y)=>{
                      const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                      if(!latest||!latest.graphPoints?.[index])return;
                      const changed={...latest,graphPoints:latest.graphPoints.map((p,i)=>
                        i===index?{...p,x,y}:p)};
                      if(!pendingEditorBases.current.has(latest.id))pendingEditorBases.current.set(latest.id,latest);
                      commit(itemsRef.current.map(candidate=>candidate.id===latest.id?changed:candidate) ,{publishLiveEdits:false});
                      workChannel.current?.publishEdit(latest.id,editorDiff(latest,changed));
                    }:undefined}
                  onSchoolDiagramChange={canEdit&&!item.locked&&isSchoolDiagramId(item.graphFigureId)?(diagram)=>{
                    const before=itemsRef.current.find(candidate=>candidate.id===item.id);
                    if(!before||before.locked||before.graphFigureId!==item.graphFigureId||!before.schoolDiagram)return;
                    const base=item.schoolDiagram;
                    if(!base||base.kind!==diagram.kind||before.schoolDiagram.kind!==diagram.kind)return;
                    // A response from a stale sentence must never change a new teacher assignment.
                    if(diagram.kind==="sentence-builder"&&before.schoolDiagram.kind==="sentence-builder"&&
                       JSON.stringify(diagram.parts)!==JSON.stringify(before.schoolDiagram.parts))return;
                    if(diagram.kind==="geo-training"&&before.schoolDiagram.kind==="geo-training"&&
                       (diagram.exercise!==before.schoolDiagram.exercise||diagram.relation!==before.schoolDiagram.relation||diagram.reverse!==before.schoolDiagram.reverse||
                        JSON.stringify(diagram.countryCodes)!==JSON.stringify(before.schoolDiagram.countryCodes)))return;
                    const merged=mergeEditedValue(base,diagram,before.schoolDiagram);
                    const allowed=isStudent?restrictStudentDiagramChange(before.schoolDiagram,merged,before.graphFigureId):merged;
                    if(!allowed||!isSchoolDiagram(allowed))return;
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?
                      {...candidate,schoolDiagram:allowed}:candidate));
                  }:undefined}
                  suspendPeriodicWindows={periodicEditorItem?.id===item.id}
                  onPeriodicLayoutChange={canEdit&&!item.locked&&item.graphFigureId==="chem-periodic"?(nextLayout)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,sciencePeriodicLayout:nextLayout}:candidate));
                  }:undefined}
                  onPeriodicChange={canEdit&&!item.locked&&item.graphFigureId==="chem-periodic"?(marked)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,sciencePeriodicHighlights:marked}:candidate));
                  }:undefined}
                  onPlaneZoom={isCoordinatePlane(item)&&canEdit&&!presentation&&tool==="select"&&!item.locked&&!structurallyLockedForStudent(item)?(factor)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?zoomCoordinatePlane(candidate,factor):candidate));
                  }:undefined}
                  onGridChange={!item.locked&&canEdit&&!structurallyLockedForStudent(item)?(enabled)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,graphGrid:enabled}:candidate));
                  }:undefined}
                  onSnapChange={!item.locked&&canEdit&&!structurallyLockedForStudent(item)?(enabled)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,graphSnap:enabled}:candidate));
                  }:undefined}
                  onRotate={!item.locked&&canEdit&&(isSolidFigure(item.graphFigureId))?(rotationX,rotationY)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,graphRotationX:rotationX,graphRotationY:rotationY}:candidate));
                  }:undefined}
                  onRayChange={boardGeometryMode?.id===item.id&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)&&item.graphFigureId==="ray"&&activeBoardGeometryMode(item)==="move"?(x,y)=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?{...candidate,graphPoints:(candidate.graphPoints??[]).map((p,i)=>i===1?{...p,x,y}:p)}:candidate));
                  }:undefined}
                  onCloseFreePolygon={graphPointEditId===item.id&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)&&item.graphFigureId==="free"?()=>{
                    commit(itemsRef.current.map(candidate=>candidate.id===item.id?closeFreeSketchBoard(candidate):candidate));
                    setSelected([item.id]);
                  }:undefined}
                  onAddPoint={isCoordinatePointGraph(item)&&tool==="select"&&!presentation&&!space&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)?(x,y)=>{
                    if(Date.now()>=coordinateDoubleTapUntil.current)addCoordinatePlanePoint(item.id,x,y);
                  }:graphPointEditId===item.id&&item.graphPurpose!=="geometry"&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)&&item.graphFigureId!=="ray"&&!isSolidFigure(item.graphFigureId) ? (x,y)=>{
                    commit(itemsRef.current.map(candidate=>{
                      if(candidate.id!==item.id)return candidate;
                      const points=candidate.graphPoints??[];
                      if(points.length>=40)return candidate;
                      if(candidate.graphFigureId==="free")return appendFreeSketchBoard(candidate,x,y);
                      const next={x,y:candidate.graphPurpose==="number-line"?0:y,
                        label:candidate.graphPurpose==="geometry"&&!candidate.graphFigureId?.startsWith("physics-")?nextGeometryPointLabel(points):"",color:"#111111"};
                      return {...candidate,graphPoints:[...points,next]};
                    }));
                    setSelected([item.id]);
                  } : undefined}
                  onPickPoint={item.graphPurpose==="geometry"&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!isSolidFigure(item.graphFigureId)&&!isSchoolDiagramId(item.graphFigureId)&&!item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("chem-")&&activeBoardGeometryMode(item)!=="move"?(index)=>selectBoardGeometryPoint(item,index):undefined}
                  onCreateAndPickPoint={item.graphPurpose==="geometry"&&selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!isSolidFigure(item.graphFigureId)&&!isSchoolDiagramId(item.graphFigureId)&&!item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("chem-")&&activeBoardGeometryMode(item)!=="move"?(x,y)=>tapBoardGeometryBlank(item,x,y):undefined}
                  pickedPoints={selectedBoardGeometryPoints(item)??[]}
                  onRemovePoint={isCoordinatePointGraph(item)&&tool==="select"&&!presentation&&!space&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)?(index)=>{
                    const latest=itemsRef.current.find(candidate=>candidate.id===item.id);
                    if(!latest||latest.locked||!isCoordinatePointGraph(latest)||structurallyLockedForStudent(latest))return;
                    const target=resolveCoordinatePointIndex(latest.graphPoints??[],item.graphPoints??[],index);
                    if(target<0)return;
                    commit(itemsRef.current.map(candidate=>candidate.id===latest.id?removeGraphBoardPoint(latest,target):candidate));setSelected([item.id]);
                  }:selectedIds.has(item.id)&&tool==="select"&&!item.locked&&canEdit&&!structurallyLockedForStudent(item)&&item.graphPurpose==="geometry"&&item.graphFigureId!=="ray"&&!isSolidFigure(item.graphFigureId)&&!isSchoolDiagramId(item.graphFigureId)&&!item.graphFigureId?.startsWith("physics-")&&!item.graphFigureId?.startsWith("chem-")?(index)=>{commit(itemsRef.current.map(candidate=>candidate.id===item.id?removeGraphBoardPoint(candidate,index):candidate));setSelected([item.id]);setBoardGeometryError("");} : undefined}/> }
                {item.kind === "checklist" && <ChecklistView item={item} onToggle={canEdit && !presentation && !item.locked ? (indexValue) => {
                  const latest=studyDurableItem(item),entries=latest?.checklistItems;
                  if(!membershipCanSend()||!latest||!entries||!legacyStudyActionMatches(latest,item)||
                    !Number.isInteger(indexValue)||indexValue<0||indexValue>=entries.length){
                    setNotice("Чек-лист изменился. Отметьте актуальный пункт.");return;
                  }
                  const nextDone=entries.map((_,index)=>index===indexValue?!(latest.checklistDone?.[index]===true):latest.checklistDone?.[index]===true);
                  commit(itemsRef.current.map((candidate) => candidate.id === item.id ? { ...candidate, checklistDone: nextDone } : candidate));
                } : undefined} />}
                {item.kind === "quiz" && <QuizView item={item} onSelect={canEdit&&!item.locked ? (indexValue) => selectQuizAnswer(item, indexValue) : undefined} />}
                {item.kind === "flashcard" && <FlashcardView item={item} onFlip={canEdit&&!item.locked ? () => flipFlashcard(item) : undefined} />}
                {item.kind === "cover" && editing !== item.id && <CoverView item={item} onToggle={canEdit && !isStudent && !item.locked ? () => toggleCover(item) : undefined} />}
                {item.locked && <div className="object-lock-badge" aria-label="Объект заблокирован"><Icon name="lock" size={13} /></div>}
                {item.kind === "sticky" && <>
                  <BoardStickyText item={item}/>
                  <BoardStickerInk item={item}/>
                </>}
                {(item.kind === "text" || item.kind === "frame" || item.kind === "comment") &&
                  (editing === item.id ? (
                    <textarea
                      ref={editor}
                      key={item.id}
                      autoFocus
                      aria-label="Текст объекта"
                      className={item.kind === "frame" ? "text-editor frame-editor" : item.kind === "comment" ? "text-editor comment-editor" : "text-editor"}
                      style={item.kind === "text" ? { fontSize: item.fontSize ?? 20, color:item.color??"#202124", lineHeight:item.lineHeight??1.45, textAlign: item.textAlign ?? "left", fontWeight: item.fontWeight ?? "normal", fontStyle: item.fontStyle ?? "normal", textDecoration: item.textDecoration ?? "none" } : undefined}
                      value={draft}
                      placeholder="Введите текст…"
                      onChange={(e) => {
                        draftRef.current = e.target.value;
                        if(textEditSession.current?.id===item.id)
                          textEditSession.current=updateTextEdit(textEditSession.current,e.target.value);
                        setDraft(e.target.value);
                        workChannel.current?.publishEdit(item.id,[{path:["text"],kind:"set",value:e.target.value}]);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      onPointerUp={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      onBlur={()=>finishEdit()}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.nativeEvent.isComposing) return;
                        if (e.code === "Escape") {
                          e.preventDefault();
                          finishEdit(true);
                        } else if (item.kind === "frame" && e.code === "Enter") {
                          e.preventDefault();
                          finishEdit();
                        } else if ((e.ctrlKey || e.metaKey) && e.code === "Enter") {
                          e.preventDefault();
                          finishEdit();
                        }
                      }}
                    />
                  ) : item.kind === "frame" || item.kind === "comment" ? null : (
                    <BoardTextDisplay item={item}/>
                  ))}
              </div>
              );
            })}
            {undefined}
            {(preview && (
              <div
                className={`gesture-preview preview-${preview.kind}`}
                style={{ left: preview.x, top: preview.y, width: preview.width, height: preview.height }}
              >
                {preview.kind === "connector" ? <Connector item={preview} /> : <Ink item={preview} />}
              </div>
            ))}
          </div>
          {presentation && presentationLaser && presentationLaserPos && !presentationBlackout && <div className="presentation-laser-dot" style={{ left: presentationLaserPos.x, top: presentationLaserPos.y }} aria-hidden="true" />}
          {presentation && presentationSpotlight && presentationSpotlightPos && !presentationBlackout && (
            <div
              className="presentation-spotlight"
              style={{ background: `radial-gradient(circle ${presentationSpotlightRadius}px at ${presentationSpotlightPos.x}px ${presentationSpotlightPos.y}px, transparent 0, transparent ${Math.max(10, presentationSpotlightRadius - 2)}px, rgba(8,9,12,.72) ${presentationSpotlightRadius + 2}px)` }}
              aria-hidden="true"
            />
          )}
          {presentation && presentationBlackout && <div className="presentation-blackout" onPointerDown={(e) => e.stopPropagation()} onDoubleClick={() => setPresentationBlackout(false)}><div><strong>Экран затемнён</strong><span>B или двойной щелчок — вернуться к слайду</span></div></div>}
          <div ref={fastPanSelection} className="board-selection-pan-layer">
          {singleSelected?.kind === "connector" && selectedConnectorEndpoints && !editing && !selectionLocked &&
            (true) && (
            <div className="connector-endpoint-overlay" aria-label="Редактирование соединительной линии">
              <svg className="connector-selection-line" aria-hidden="true">
                {singleSelected.connectorRouting === "elbow" ? (
                  <path d={`M ${selectedConnectorEndpoints.start.x} ${selectedConnectorEndpoints.start.y} H ${(selectedConnectorEndpoints.start.x + selectedConnectorEndpoints.end.x) / 2} V ${selectedConnectorEndpoints.end.y} H ${selectedConnectorEndpoints.end.x}`} />
                ) : (
                  <line
                    x1={selectedConnectorEndpoints.start.x}
                    y1={selectedConnectorEndpoints.start.y}
                    x2={selectedConnectorEndpoints.end.x}
                    y2={selectedConnectorEndpoints.end.y}
                  />
                )}
              </svg>
              <button
                className={`connector-endpoint-handle ${singleSelected.connectorStartBinding ? "attached" : ""}`}
                data-connector-endpoint="start"
                style={{ left: selectedConnectorEndpoints.start.x, top: selectedConnectorEndpoints.start.y }}
                title={singleSelected.connectorStartBinding ? "Начало привязано к объекту · перетащите, чтобы изменить" : "Перетащите начало линии"}
                aria-label="Начало соединительной линии"
              />
              <button
                className={`connector-endpoint-handle ${singleSelected.connectorEndBinding ? "attached" : ""}`}
                data-connector-endpoint="end"
                style={{ left: selectedConnectorEndpoints.end.x, top: selectedConnectorEndpoints.end.y }}
                title={singleSelected.connectorEndBinding ? "Конец привязан к объекту · перетащите, чтобы изменить" : "Перетащите конец линии"}
                aria-label="Конец соединительной линии"
              />
            </div>
          )}
          {singleSelected && singleSelected.kind !== "connector" && selectionScreenBounds && !objectEditorOpen && !selectionLocked && (
            <div
              className="screen-transform-overlay"
              data-object={singleSelected.id}
              style={{
                ...transformOverlay,
                transform: singleSelected.rotation ? `rotate(${singleSelected.rotation}deg)` : undefined,
              }}
            >
              <div className="screen-selection-frame" />
              <button type="button" className="lektrus-selection-move-grip" data-object={singleSelected.id}
                data-board-selection-grip="true" aria-label="Переместить выделенный объект"
                title="Перетащите, чтобы переместить объект">
                <Icon name="hand" size={13} />
                <span>Переместить</span>
              </button>
              {(<>
              <div className="screen-rotate-connector" />
              <button
                className="screen-rotate-handle"
                data-transform-handle="rotate"
                tabIndex={-1}
                title="Повернуть мышью · Shift — шаг 90°"
                aria-label="Повернуть объект"
              >
                <Icon name="rotate-right" size={14} />
              </button></>)}
              {((["nw","n","ne","e","se","s","sw","w"] as const).map((h) => (
                <button
                  key={h}
                  className={`screen-resize-handle screen-handle-${h}`}
                  data-transform-handle={h}
                  tabIndex={-1}
                  title="Изменить размер · Shift на углу — сохранить пропорции"
                  aria-label="Изменить размер"
                />
              )))}
            </div>
          )}
          {selectedItems.length > 1 && selectionScreenBounds && !objectEditorOpen && !selectionLocked && (
            <div
              className="screen-transform-overlay screen-transform-group"
              style={{
                ...transformOverlay,
              }}
            >
              <div className="screen-selection-frame" />
              <button type="button" className="lektrus-selection-move-grip" data-group-selection-drag="true"
                aria-label="Переместить выделенную группу"
                title="Перетащите, чтобы переместить всю группу">
                <Icon name="hand" size={13} />
                <span>Группа</span>
              </button>
              {(<>
              <div className="screen-rotate-connector" />
              <button
                className="screen-rotate-handle"
                data-group-transform-handle="rotate"
                tabIndex={-1}
                title="Повернуть всю группу · Shift — шаг 90°"
                aria-label="Повернуть группу"
              >
                <Icon name="rotate-right" size={14} />
              </button>
              {(["nw","n","ne","e","se","s","sw","w"] as const).map((h) => (
                <button
                  key={h}
                  className={`screen-resize-handle screen-handle-${h}`}
                  data-group-transform-handle={h}
                  tabIndex={-1}
                  title="Масштабировать всю группу"
                  aria-label="Масштабировать группу"
                />
              ))}</>)}
              <div className="group-count-badge">{selectedItems.length}</div>
            </div>
          )}
          {selectionLocked && selectionScreenBounds && selectedItems.length > 0 && !editing && (
            <div
              className="screen-transform-overlay screen-transform-locked"
              style={{
                left: selectionScreenBounds.left,
                top: selectionScreenBounds.top,
                width: selectionScreenBounds.width,
                height: selectionScreenBounds.height,
              }}
            >
              <div className="screen-selection-frame" />
              <div className="locked-selection-badge"><Icon name="lock" size={13} /> Заблокировано</div>
            </div>
          )}
          {singleSelected?.kind==="graph"&&singleSelected.graphPurpose==="geometry"&&
            boardGeometryMode?.id===singleSelected.id&&
            canEdit&&!singleSelected.locked&&!selectionLocked&&tool==="select"&&!graphEditorId&&
            !isSolidFigure(singleSelected.graphFigureId)&&!isSchoolDiagramId(singleSelected.graphFigureId)&&
            !singleSelected.graphFigureId?.startsWith("physics-")&&!singleSelected.graphFigureId?.startsWith("chem-")&&
            <LektrusBoardGeometryPanel key={singleSelected.id} item={singleSelected}
              mode={activeBoardGeometryMode(singleSelected)}
              selected={selectedBoardGeometryPoints(singleSelected)??[]}
              error={selectedBoardGeometryPoints(singleSelected)===null?staleBoardGeometrySelection:boardGeometryError}
              onMode={mode=>changeBoardGeometryMode(singleSelected,mode)}
              onPickBack={()=>setBoardGeometryMode(state=>state?.id===singleSelected.id?{...state,selected:state.selected.slice(0,-1)}:state)}
              onClear={()=>{setBoardGeometryMode(state=>state?.id===singleSelected.id?{...state,selected:[]}:state);setBoardGeometryError("")}}
              onFinish={()=>{
                const latest=editableBoardGeometry(singleSelected);if(!latest)return;
                const selected=selectedBoardGeometryPoints(latest);
                if(!selected){cancelBoardGeometrySelection(latest,"polygon");return;}
                if(updateBoardGeometry(latest,linkBoardGeometry(latest,"polygon",selected)))
                  rememberBoardGeometrySelection(latest,"polygon",[]);
              }}
              onAdjust={(mode,value)=>applyBoardGeometrySelection(singleSelected,mode,value)}
              onConstraint={(mode,value)=>constrainBoardGeometrySelection(singleSelected,mode,value)}
              onRelease={index=>{commit(itemsRef.current.map(item=>item.id===singleSelected.id?releaseBoardGeometryConstraint(item,index):item));setBoardGeometryError("")}}
              onSchool={kind=>updateBoardGeometry(singleSelected,schoolBoardGeometry(singleSelected,kind))}
              onRemove={(kind,index)=>{commit(itemsRef.current.map(item=>item.id===singleSelected.id?removeBoardGeometryElement(item,kind,index):item));setBoardGeometryMode(state=>state?.id===singleSelected.id?{...state,selected:[]}:state)}}
              onRemoveSchool={group=>{commit(itemsRef.current.map(item=>item.id===singleSelected.id?removeBoardGeometrySchoolGroup(item,group):item));setBoardGeometryMode(state=>state?.id===singleSelected.id?{...state,selected:[]}:state)}}
              onPointEdit={(index,change)=>updateBoardGeometry(singleSelected,editBoardGeometryPoint(singleSelected,index,change))}
              onRemovePoint={index=>{commit(itemsRef.current.map(item=>item.id===singleSelected.id?removeGraphBoardPoint(item,index):item));setBoardGeometryMode(state=>state?.id===singleSelected.id?{...state,selected:[]}:state)}}
              onNewLine={()=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,graphFreePathStart:item.graphPoints?.length??0}:item))}
              onClosePolygon={()=>updateBoardGeometry(singleSelected,{item:closeFreeSketchBoard(singleSelected)})}
              onToggle={field=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,[field]:item[field]===false}:item))}
            />}
          {selectionScreenBounds && selectedItems.length > 0 && !objectEditorOpen && (
            <div
              ref={selectionToolbarRef}
              className={`selection-toolbar-screen ${singleSelected?.kind==="graph"?"lektrus-graph-selection-toolbar":""}`}
              data-more-direction={selectionToolbarTop<440?"down":"up"}
              style={{
                left: selectionToolbarLeft,
                top: selectionToolbarTop,
              }}
              onPointerDown={selectionToolbarPointerDown}
              onClick={selectionToolbarClick}
            >
              <span className="selection-toolbar-info">
                {selectedItems.length === 1
                  ? `${Math.round(selectedItems[0].width)} × ${Math.round(selectedItems[0].height)}${selectedItems[0].rotation ? ` · ${Math.round(selectedItems[0].rotation!)}°` : ""}`
                  : `${selectedItems.length} объектов`}
              </span>

              {singleSelected&&canEdit&&!selectionLocked&&!structurallyLockedForStudent(singleSelected)&&
                (singleSelected.kind==="text"||canCropImage(singleSelected))&&
                <button type="button" className="selection-edit-action" data-board-interactive="true"
                  title={singleSelected.kind==="image"?"Обрезать изображение":"Редактировать текст"} aria-label={singleSelected.kind==="image"?"Обрезать изображение":"Редактировать текст"}
                  onClick={lectrisEditSelected}><Icon name="rename" size={15}/><span>{singleSelected.kind==="image"?"Обрезать":"Редактировать"}</span></button>}
              {singleSelected?.kind === "linkmedia" && !selectionLocked && (<span className="linkmedia-selection-controls"><button type="button" onClick={()=>openLinkMediaEditor(singleSelected)} title="Изменить ссылку"><Icon name="rename" size={15}/><span>Ссылка</span></button><a href={singleSelected.mediaUrl} target="_blank" rel="noreferrer" onPointerDown={e=>e.stopPropagation()} title="Открыть источник"><Icon name="open" size={15}/></a></span>)}
              {singleSelected?.kind === "frame" && !selectionLocked && (
                <button type="button" className="frame-name-action" onClick={renameSelectedFrame} title="Переименовать фрейм · Enter / F2">
                  <Icon name="rename" size={15} />
                  <span>{singleSelected.text.trim() || "Без названия"}</span>
                </button>
              )}
              {singleSelected?.kind === "frame" && canEdit && (true) && (
                <span className="frame-order-controls">
                  <label title="Номер слайда">№ <input type="number" min={1} max={Math.max(1,items.filter(item=>item.kind==="frame"&&!item.hidden).length)}
                    value={1+items.filter(item=>item.kind==="frame"&&!item.hidden).sort((a,b)=>(a.presentationOrder??items.indexOf(a))-(b.presentationOrder??items.indexOf(b))).findIndex(item=>item.id===singleSelected.id)}
                    onChange={e=>setSelectedFramePosition(Number(e.target.value))} onPointerDown={e=>e.stopPropagation()} /></label>
                  {canChangeObjectLocks&&<button type="button" onClick={toggleFrameFixation} title={singleSelected.locked?"Разрешить перемещение":"Зафиксировать положение"}>
                    <Icon name={singleSelected.locked?"unlock":"lock"} size={15}/><span>{singleSelected.locked?"Открепить":"Зафиксировать"}</span>
                  </button>}
                </span>
              )}
              {singleSelected?.kind === "comment" && !selectionLocked && (
                <span className="comment-selection-controls">
                  <button type="button" className={singleSelected.resolved ? "active" : ""} onClick={toggleSelectedCommentResolved} title={singleSelected.resolved ? "Открыть комментарий снова" : "Отметить комментарий решённым"}><Icon name="check" size={15}/></button>
                  <button type="button" onClick={() => startEdit(singleSelected)} title="Редактировать комментарий"><Icon name="rename" size={15}/></button>
                  {singleSelected.commentTargetId && <button type="button" onClick={detachSelectedComment} title="Отвязать комментарий от объекта"><Icon name="unlink" size={15}/></button>}
                </span>
              )}
              {singleSelected?.kind === "table" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && canEditTable && (
                <button type="button" className="table-edit-action" onClick={() => openTableEditor(singleSelected)} title="Редактировать таблицу">
                  <Icon name="table" size={15}/><span>{singleSelected.tableRows ?? 3}×{singleSelected.tableCols ?? 3}</span>
                </button>
              )}
              {singleSelected?.kind === "checklist" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <button type="button" className="checklist-edit-action" onClick={() => openChecklistEditor(singleSelected)} title="Редактировать чек-лист"><Icon name="checklist" size={15}/><span>{singleSelected.checklistDone?.filter(Boolean).length ?? 0}/{singleSelected.checklistItems?.length ?? 1}</span></button>
              )}
              {singleSelected?.kind === "quiz" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <span className="quiz-selection-controls">
                  <button type="button" className="quiz-edit-action" onClick={() => openQuizEditor(singleSelected)} title="Редактировать мини-тест"><Icon name="quiz" size={15}/><span>{singleSelected.quizOptions?.length ?? 2}</span></button>
                  <button type="button" className={singleSelected.quizRevealed ? "active" : ""} onClick={() => toggleQuizReveal(singleSelected)} title={singleSelected.quizRevealed ? "Скрыть правильный ответ" : "Показать правильный ответ"}><Icon name={singleSelected.quizRevealed ? "eye-off" : "eye"} size={15}/></button>
                  <button type="button" onClick={() => resetQuizAnswer(singleSelected)} title="Сбросить выбранный ответ"><Icon name="reset" size={15}/></button>
                </span>
              )}
              {singleSelected?.kind === "flashcard" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <span className="flashcard-selection-controls">
                  <button type="button" onClick={() => openFlashcardEditor(singleSelected)} title="Редактировать карточку"><Icon name="flashcard" size={15}/><span>Редактировать</span></button>
                  <button type="button" className={singleSelected.flashcardFlipped ? "active" : ""} onClick={() => flipFlashcard(singleSelected)} title="Перевернуть карточку"><Icon name="flip" size={15}/><span>{singleSelected.flashcardFlipped ? "Вопрос" : "Ответ"}</span></button>
                </span>
              )}
              {singleSelected?.kind === "cover" && !isStudent && !selectionLocked && (
                <span className="cover-selection-controls"><button type="button" className={singleSelected.coverOpen ? "active" : ""} onClick={() => toggleCover(singleSelected)} title="Прозрачность шторки"><Icon name={singleSelected.coverOpen ? "eye-off" : "eye"} size={15}/><span>{singleSelected.coverOpen ? "Закрыть" : "Прозрачная"}</span></button>{(<input type="range" min="0" max="100" value={Math.round((singleSelected.coverOpen?0:(singleSelected.coverOpacity??1))*100)} onChange={e=>{const opacity=Number(e.target.value)/100;commit(itemsRef.current.map(i=>i.id===singleSelected.id?{...i,coverOpen:opacity===0,coverOpacity:opacity}:i))}} aria-label="Непрозрачность шторки"/>)}</span>
              )}
              {singleSelected?.kind === "fraction" && !selectionLocked && canEditFractionDefinition(singleSelected) && !structurallyLockedForStudent(singleSelected) && (<span className="graph-selection-controls"><button type="button" onClick={()=>openFractionEditor(singleSelected)} title="Редактировать дробь"><Icon name="shape" size={15}/><span>Дробь</span></button></span>)}
              {singleSelected?.kind==="graph"&&isSubjectBoard(singleSelected)&&
                canEdit&&roleCapabilities.canUseTeacherTools&&!selectionLocked&&!singleSelected.locked&&(
                <span className="graph-selection-controls lektrus-subject-board-controls">
                 {boardTone(singleSelected)==="chemistry"&&<button type="button" data-board-interactive="true"
                  onPointerDown={e=>e.stopPropagation()} onClick={()=>openSubjectBoardEntry(singleSelected,"equation")}>
                  <Icon name="formula" size={15}/><span>Редактор уравнений</span></button>}
                 <button type="button" data-board-interactive="true"
                  onPointerDown={e=>e.stopPropagation()} onClick={()=>openSubjectBoardEntry(singleSelected,"task")}>
                  <Icon name="section-assignments" size={15}/><span>Создать задание</span></button>
                </span>)}
              {singleSelected?.kind==="graph"&&canOpenGraphContentEditor(singleSelected)&&!isSubjectBoard(singleSelected)&&(singleSelected.graphPurpose!=="geometry"||isSchoolDiagramId(singleSelected.graphFigureId)||!!singleSelected.graphFigureId?.startsWith("physics-")||!!singleSelected.graphFigureId?.startsWith("chem-")||singleSelected.graphFigureId==="lektrus-chart")&&canEdit&&!selectionLocked&&!structurallyLockedForStudent(singleSelected)&&(
                <span className="graph-selection-controls">
                  <button type="button" data-board-interactive="true"
                    className="lektrus-graph-edit-secondary" aria-label="Настроить учебный объект"
                    onPointerDown={e=>e.stopPropagation()}
                    onClick={e=>{e.preventDefault();e.stopPropagation();setGraphPointEditId(null);openGraphEditor(singleSelected)}}
                    title="Открыть настройки учебного объекта">
                    <Icon name="settings" size={15}/><span>Настроить</span>
                  </button>
                </span>)}
              {singleSelected?.kind === "formula" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <span className="formula-selection-controls">
                  <button type="button" className="formula-edit-action" onClick={() => openFormulaEditor(singleSelected)} title="Редактировать формулу"><Icon name="formula" size={15}/><span>{singleSelected.fontSize ?? 28}px</span></button>
                  <button type="button" className="formula-fit-action" onClick={fitSelectedFormula} title="Подогнать рамку по формуле"><Icon name="fit" size={15}/></button>
                </span>
              )}

              {(singleSelected?.kind === "text" || singleSelected?.kind === "sticky" || singleSelected?.kind === "shape" || singleSelected?.kind === "frame" || singleSelected?.kind === "formula" || singleSelected?.kind === "checklist" || singleSelected?.kind === "quiz" || singleSelected?.kind === "flashcard" || singleSelected?.kind === "cover" || singleSelected?.kind === "connector") && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <span className="object-color-menu"><button type="button" className="object-color-trigger" onClick={()=>setColorMenuOpen(v=>!v)} title="Цвет"><span style={{background:singleSelected.color??"#5355c9"}}/>Цвет</button>{colorMenuOpen&&<span className="object-color-popover">{(singleSelected.kind==="sticky"?["#fff3a6","#ffd9de","#dff5c8","#dcecff","#eadcff","#ffffff"]:["#202124","#5355c9","#2f855a","#d97706","#dc4c64","#8b5cf6","#0ea5e9","#64748b","#ffffff"]).map(value=><button type="button" key={value} className="object-color-square" style={{background:value}} onClick={()=>{recolorSelected(value);setColorMenuOpen(false)}} aria-label={`Цвет ${value}`}/>)}</span>}</span>
              )}
              {(singleSelected?.kind === "text" || singleSelected?.kind === "formula" || singleSelected?.kind === "table" || singleSelected?.kind === "checklist" || singleSelected?.kind === "quiz" || singleSelected?.kind === "flashcard" || singleSelected?.kind === "cover") && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (
                <span className="font-size-controls" title={singleSelected.kind === "formula" ? "Размер формулы" : singleSelected.kind === "table" ? "Размер текста таблицы" : singleSelected.kind === "checklist" ? "Размер текста чек-листа" : singleSelected.kind === "quiz" ? "Размер текста вопроса" : singleSelected.kind === "flashcard" ? "Размер текста карточки" : singleSelected.kind === "cover" ? "Размер текста шторки" : "Размер текста"}>
                  <button type="button" onClick={() => changeFontSize(-2)} aria-label="Уменьшить размер">A−</button>
                  <span>{singleSelected.fontSize ?? (singleSelected.kind === "formula" ? 28 : singleSelected.kind === "table" ? 13 : singleSelected.kind === "checklist" || singleSelected.kind === "quiz" ? 15 : singleSelected.kind === "flashcard" ? 18 : singleSelected.kind === "cover" ? 17 : 20)}</span>
                  <button type="button" onClick={() => changeFontSize(2)} aria-label="Увеличить размер">A+</button>
                </span>
              )}
              {singleSelected?.kind==="connector"&&!selectionLocked&&<span className="lektrus-connector-quick">
                  <details className="connector-quick-menu" data-dismiss-outside><summary title="Тип линии и направление" aria-label="Тип линии и направление"><Icon name={(singleSelected.connectorStyle??"arrow")==="line"?"line":singleSelected.connectorStyle==="double"?"arrow-double":"arrow-one"} size={16}/><span>Тип</span></summary><div className="connector-quick-popover"><strong>Тип линии</strong><div className="connector-quick-choices">{(["line","arrow","double"] as ConnectorStyle[]).map(v=><button key={v} type="button" className={(singleSelected.connectorStyle??"arrow")===v?"active":""} onClick={()=>setSelectedConnectorStyle(v)} title={v==="line"?"Линия":v==="arrow"?"Стрелка":"Двусторонняя"}><Icon name={v==="line"?"line":v==="arrow"?"arrow-one":"arrow-double"} size={17}/></button>)}</div><label>Направление<select value={singleSelected.connectorRouting??"straight"} onChange={e=>setSelectedConnectorRouting(e.target.value as ConnectorRouting)}><option value="straight">Прямая</option><option value="elbow">Ломаная</option></select></label></div></details>
                  <details className="connector-quick-menu" data-dismiss-outside><summary title="Цвет линии" aria-label="Цвет линии"><span className="connector-quick-swatch" style={{background:singleSelected.color??"#5355c9"}}/><span>Цвет</span></summary><div className="connector-quick-popover"><strong>Цвет линии</strong><LektrusColorPicker userId={authUser.id} compact label="Цвет линии" value={singleSelected.color??"#5355c9"} onChange={recolorSelected}/></div></details>
                  <details className="connector-quick-menu" data-dismiss-outside><summary title="Толщина линии" aria-label="Толщина линии"><Icon name="line" size={16}/><span>{singleSelected.weight??3}px</span></summary><div className="connector-quick-popover"><strong>Толщина линии</strong><label><input type="range" min={1} max={16} value={singleSelected.weight??3} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,weight:Number(e.target.value)}:item))}/><output>{singleSelected.weight??3}px</output></label></div></details>
                  {singleSelected.connectorStyle!=="line"&&<><details className="connector-quick-menu" data-dismiss-outside><summary title="Форма наконечника" aria-label="Форма наконечника"><Icon name="arrow-one" size={16}/><span>Конец</span></summary><div className="connector-quick-popover"><strong>Форма наконечника</strong><select value={singleSelected.arrowHeadStyle??"triangle"} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,arrowHeadStyle:e.target.value as ArrowHeadStyle}:item))}><option value="triangle">Треугольник</option><option value="open">Открытый</option><option value="stealth">Заострённый</option><option value="diamond">Ромб</option><option value="oval">Овал</option></select></div></details>
                  <details className="connector-quick-menu" data-dismiss-outside><summary title="Размер наконечника" aria-label="Размер наконечника"><Icon name="arrow-double" size={16}/><span>Размер</span></summary><div className="connector-quick-popover"><strong>Размер наконечника</strong><label><input type="range" min={4} max={24} value={singleSelected.arrowHeadSize??8} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,arrowHeadSize:Number(e.target.value)}:item))}/><output>{singleSelected.arrowHeadSize??8}px</output></label></div></details></>}
                </span>}
              {(singleSelected?.kind === "image" || singleSelected?.kind === "pdf") && (
                <span className="media-selection-controls">
                  {singleSelected.kind === "pdf" && (
                    <span className="pdf-page-controls" title="Навигация по PDF">
                      <button type="button" disabled={selectionLocked || !pdfPageCount || (singleSelected.pdfPage ?? 1) <= 1} onClick={() => changePdfPage(singleSelected, -5)} aria-label="На 5 страниц назад">«</button>
                      <button type="button" disabled={selectionLocked || !pdfPageCount || (singleSelected.pdfPage ?? 1) <= 1} onClick={() => changePdfPage(singleSelected, -1)} aria-label="Предыдущая страница PDF">‹</button>
                      <input key={`pdf-page-${singleSelected.id}-${singleSelected.pdfPage ?? 1}`} type="number" min="1" max={pdfPageCount??1} disabled={selectionLocked||!pdfPageCount} defaultValue={singleSelected.pdfPage ?? 1} title={pdfPageCount?`Всего страниц: ${pdfPageCount}`:"Определяется число страниц PDF"} aria-label="Номер страницы PDF" onPointerDown={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.currentTarget.blur(); }} onBlur={(e) => {e.currentTarget.value=String(setPdfPage(singleSelected, Number(e.currentTarget.value))??singleSelected.pdfPage??1)}}/>
                      <button type="button" disabled={selectionLocked||!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => changePdfPage(singleSelected, 1)} aria-label="Следующая страница PDF">›</button>
                      <button type="button" disabled={selectionLocked||!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => changePdfPage(singleSelected, 5)} aria-label="На 5 страниц вперёд">»</button>
                      <button type="button" disabled={selectionLocked||!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => duplicateNextPdfPage(singleSelected)} aria-label="Добавить следующую страницу PDF рядом" title="Создать рядом копию с следующей страницей"><Icon name="duplicate" size={13}/></button>
                    </span>
                  )}
                  <button type="button" onClick={() => void openMediaAsset(singleSelected)} title={singleSelected.kind === "pdf" ? "Открыть PDF отдельно" : "Открыть изображение отдельно"}><Icon name="open" size={16} /></button>
                  <button type="button" onClick={() => void downloadMediaAsset(singleSelected)} title="Скачать исходный файл"><Icon name="download" size={16} /></button>
                </span>
              )}

              <span className="selection-toolbar-separator" />
              <button type="button" className="icon-action" onClick={duplicateSelected} title="Дублировать · Ctrl+D"><Icon name="duplicate" size={16} /></button>
              {canChangeObjectLocks&&selectedItems.some(isLockableBoardItem)&&<button type="button" className="icon-action" onClick={toggleLockSelected} title={selectionLocked ? "Разблокировать" : "Заблокировать"}><Icon name={selectionLocked ? "unlock" : "lock"} size={16} /></button>}
              {singleSelected?.kind !== "connector" && (
                <>
                  <button type="button" className="icon-action" disabled={selectionLocked} onClick={() => rotateSelected(-90)} title="Повернуть на 90° влево · Alt+←"><Icon name="rotate-left" size={16} /></button>
                  <button type="button" className="icon-action" disabled={selectionLocked} onClick={() => rotateSelected(90)} title="Повернуть на 90° вправо · Alt+→"><Icon name="rotate-right" size={16} /></button>
                </>
              )}

              <details className="selection-more" data-dismiss-outside onToggle={event=>{
                const details=event.currentTarget;
                details.closest(".selection-toolbar-screen")?.classList.toggle("is-more-open",details.open);
              }}>
                <summary title="Ещё действия" aria-label="Ещё действия"><Icon name="more" size={17} /></summary>
                <div className="selection-more-menu">
                  {singleSelected?.kind === "text" && !selectionLocked && (
                    <span className="text-format-controls selection-text-format-section" title="Форматирование текста">
                      <button type="button" className={singleSelected.fontWeight === "bold" ? "active" : ""} onClick={() => setSelectedTextStyle({ fontWeight: singleSelected.fontWeight === "bold" ? "normal" : "bold" })} title="Полужирный"><b>B</b></button>
                      <button type="button" className={singleSelected.fontStyle === "italic" ? "active" : ""} onClick={() => setSelectedTextStyle({ fontStyle: singleSelected.fontStyle === "italic" ? "normal" : "italic" })} title="Курсив"><i>I</i></button>
                      <button type="button" className={singleSelected.textDecoration === "underline" ? "active" : ""} onClick={() => setSelectedTextStyle({ textDecoration: singleSelected.textDecoration === "underline" ? "none" : "underline" })} title="Подчёркивание"><u>U</u></button>
                      <span className="connector-control-separator" />
                      <button type="button" className={(singleSelected.textAlign ?? "left") === "left" ? "active" : ""} onClick={() => setSelectedTextStyle({ textAlign: "left" })} title="По левому краю">≡</button>
                      <button type="button" className={singleSelected.textAlign === "center" ? "active" : ""} onClick={() => setSelectedTextStyle({ textAlign: "center" })} title="По центру">≣</button>
                      <button type="button" className={singleSelected.textAlign === "right" ? "active" : ""} onClick={() => setSelectedTextStyle({ textAlign: "right" })} title="По правому краю">≡</button>
                      <span className="connector-control-separator" />
                      <button type="button" className={(singleSelected.textList??"none")==="bullet"?"active":""} onClick={()=>setSelectedTextStyle({textList:(singleSelected.textList??"none")==="bullet"?"none":"bullet"})} title="Маркированный список">•≡</button>
                      <button type="button" className={singleSelected.textList==="number"?"active":""} onClick={()=>setSelectedTextStyle({textList:singleSelected.textList==="number"?"none":"number"})} title="Нумерованный список">1≡</button>
                      <select className="text-line-height" value={singleSelected.lineHeight??1.45} onChange={e=>setSelectedTextStyle({lineHeight:Number(e.target.value)})} title="Межстрочный интервал"><option value={1}>1,0</option><option value={1.2}>1,2</option><option value={1.45}>1,45</option><option value={1.75}>1,75</option><option value={2}>2,0</option></select>

                    </span>
                  )}
                  {singleSelected&&!isInkItem(singleSelected)&&
                    <button type="button" onClick={()=>setLectrisInspectorOpen(true)}>
                      <Icon name="settings" size={16}/><span>Настройки и свойства</span>
                    </button>}
                  <button type="button" onClick={copySelected}><Icon name="copy" size={16} /><span>Копировать</span><kbd>Ctrl+C</kbd></button>
                  <button type="button" onClick={() => void exportItemsToPng("selection")}><Icon name="download" size={16} /><span>Скачать выделение PNG</span><kbd>Ctrl+Shift+E</kbd></button>
                  {singleSelected?.kind === "frame" && !selectionLocked && (
                    <>
                      <button type="button" onClick={renameSelectedFrame}><Icon name="rename" size={16} /><span>Переименовать</span><kbd>F2</kbd></button>
                      <button type="button" onClick={() => openFrameNotesEditor(singleSelected)}><Icon name="label" size={16}/><span>Заметки к фрейму</span></button>
                      <button type="button" onClick={selectFrameContents}><Icon name="frame-contents" size={16} /><span>Выбрать содержимое</span></button>
                      <button onClick={fitSelectedFrameToContents}><Icon name="fit" size={16} /><span>Подогнать по содержимому</span></button>
                      <button onClick={() => void exportItemsToPng("frame")}><Icon name="download" size={16}/><span>Экспортировать этот фрейм PNG</span></button>
                      <button onClick={() => moveSelectedFrameInPresentation(-1)}><Icon name="chevron-left" size={16}/><span>Раньше в показе</span></button>
                      <button onClick={() => moveSelectedFrameInPresentation(1)}><Icon name="chevron-right" size={16}/><span>Позже в показе</span></button>
                      <div className="selection-more-separator" />
                      <div className="frame-preset-title">Размер фрейма</div>
                      <div className="frame-preset-row">
                        <button onClick={() => resizeSelectedFrame("16:9")}>16:9</button>
                        <button onClick={() => resizeSelectedFrame("4:3")}>4:3</button>
                        <button onClick={() => resizeSelectedFrame("A4")}>A4</button>
                      </div>
                    </>
                  )}
                  {singleSelected?.kind === "pdf" && !selectionLocked && (<>
                    <button disabled={!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => spreadPdfPages(singleSelected, 3)}><Icon name="slides" size={16}/><span>Разложить до 3 страниц</span></button>
                    <button disabled={!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => spreadPdfPages(singleSelected, 5)}><Icon name="slides" size={16}/><span>Разложить до 5 страниц</span></button>
                  </>)}
                  {selectedItems.length >= 1 && (true) && selectedItems.every((item) => item.kind !== "frame") && (
                    <button onClick={createFrameAroundSelection}><Icon name="frame" size={16} /><span>Фрейм вокруг выделения</span></button>
                  )}
                  {selectedItems.length >= 2 && !selectionHasGroup && !selectionLocked && (
                    <button onClick={groupSelected}><Icon name="group" size={16} /><span>Сгруппировать</span><kbd>Ctrl+G</kbd></button>
                  )}
                  {selectionHasGroup && !selectionLocked && (
                    <button onClick={ungroupSelected}><Icon name="ungroup" size={16} /><span>Разгруппировать</span></button>
                  )}
                  {singleSelected?.kind !== "connector" && (
                    <button disabled={selectionLocked} onClick={resetRotationSelected}><Icon name="reset-rotation" size={16} /><span>Сбросить поворот</span></button>
                  )}
                  <div className="selection-more-separator" />
                  <button disabled={selectionLocked} onClick={() => moveLayerStep(false)}><Icon name="layer-down" size={16} /><span>На слой назад</span><kbd>Ctrl+[</kbd></button>
                  <button disabled={selectionLocked} onClick={() => moveLayerStep(true)}><Icon name="layer-up" size={16} /><span>На слой вперёд</span><kbd>Ctrl+]</kbd></button>
                  <button disabled={selectionLocked} onClick={() => moveLayer(false)}><Icon name="send-back" size={16} /><span>На задний план</span></button>
                  <button disabled={selectionLocked} onClick={() => moveLayer(true)}><Icon name="send-front" size={16} /><span>На передний план</span></button>
                  {selectedItems.length > 1 && (
                    <>
                      <div className="selection-more-separator" />
                      <div className="selection-align-grid">
                        <button disabled={selectionLocked} onClick={() => alignSelected("left")} title="По левому краю"><Icon name="align-left" size={16} /></button>
                        <button disabled={selectionLocked} onClick={() => alignSelected("hcenter")} title="Центры по горизонтали"><Icon name="align-center-x" size={16} /></button>
                        <button disabled={selectionLocked} onClick={() => alignSelected("right")} title="По правому краю"><Icon name="align-right" size={16} /></button>
                        <button disabled={selectionLocked} onClick={() => alignSelected("top")} title="По верхнему краю"><Icon name="align-top" size={16} /></button>
                        <button disabled={selectionLocked} onClick={() => alignSelected("vcenter")} title="Центры по вертикали"><Icon name="align-center-y" size={16} /></button>
                        <button disabled={selectionLocked} onClick={() => alignSelected("bottom")} title="По нижнему краю"><Icon name="align-bottom" size={16} /></button>
                        {selectedItems.length >= 3 && <button disabled={selectionLocked} onClick={() => distributeSelected("x")} title="Распределить по горизонтали"><Icon name="distribute-x" size={16} /></button>}
                        {selectedItems.length >= 3 && <button disabled={selectionLocked} onClick={() => distributeSelected("y")} title="Распределить по вертикали"><Icon name="distribute-y" size={16} /></button>}
                        {selectedItems.length >= 2 && <><button disabled={selectionLocked} onClick={() => equalizeSelectedSize("width")} title="Одинаковая ширина">↔</button><button disabled={selectionLocked} onClick={() => equalizeSelectedSize("height")} title="Одинаковая высота">↕</button><button disabled={selectionLocked} onClick={() => equalizeSelectedSize("both")} title="Одинаковый размер">□</button></>}
                      </div>
                    </>
                  )}
                </div>
              </details>

              <button className="selection-toolbar-danger icon-action" disabled={selectionLocked} onClick={deleteSelected} title="Удалить · Delete"><Icon name="trash" size={16} /></button>
            </div>
          )}
          </div>
          <div ref={guideX} className="smart-guide smart-guide-vertical" style={{display:"none"}} aria-hidden="true"/>
          <div ref={guideY} className="smart-guide smart-guide-horizontal" style={{display:"none"}} aria-hidden="true"/>
          {contextMenu && createPortal(
            <div
              className="board-context-menu lektrus-context-portal"
              data-context-menu
              role="menu"
              style={{
                position:"fixed",
                left: Math.max(8,Math.min(
                  (board.current?.getBoundingClientRect().left??0)+contextMenu.x,
                  window.innerWidth-286)),
                top: Math.max(8,Math.min(
                  (board.current?.getBoundingClientRect().top??0)+contextMenu.y,
                  window.innerHeight-Math.min(510,window.innerHeight-16)-8)),
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              {selectedItems.length ? (
                <>
                  <button onClick={() => { duplicateSelected(); setContextMenu(null); }}>Дублировать <span>Ctrl+D</span></button>
                  <button onClick={() => { copySelected(); setContextMenu(null); }}>Копировать <span>Ctrl+C</span></button>
                  {singleSelected?.kind==="connector"&&!selectionLocked&&<section className="lektrus-connector-context" role="group" aria-label="Редактирование линии и стрелки">
                    <strong>Линия и стрелка</strong>
                    <div className="lektrus-connector-context-types" role="group" aria-label="Тип линии">
                      {(["line","arrow","double"] as ConnectorStyle[]).map(style=><button key={style} className={(singleSelected.connectorStyle??"arrow")===style?"active":""} onClick={()=>setSelectedConnectorStyle(style)} title={style==="line"?"Линия":style==="arrow"?"Стрелка":"Двусторонняя стрелка"}><Icon name={style==="line"?"line":style==="arrow"?"arrow-one":"arrow-double"} size={17}/></button>)}
                    </div>
                    <label>Направление <select value={singleSelected.connectorRouting??"straight"} onChange={e=>setSelectedConnectorRouting(e.target.value as ConnectorRouting)}><option value="straight">Прямая</option><option value="elbow">Ломаная</option></select></label>
                    <label>Толщина <input aria-label="Толщина выбранной линии" type="range" min={1} max={16} value={singleSelected.weight??3} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,weight:Number(e.target.value)}:item))}/><span>{singleSelected.weight??3}px</span></label>
                    <LektrusColorPicker userId={authUser.id} compact label="Цвет" value={singleSelected.color??"#5355c9"} onChange={recolorSelected}/>
                    {singleSelected.connectorStyle!=="line"&&<><label>Наконечник <select value={singleSelected.arrowHeadStyle??"triangle"} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,arrowHeadStyle:e.target.value as ArrowHeadStyle}:item))}><option value="triangle">Треугольник</option><option value="open">Открытый</option><option value="stealth">Заострённый</option><option value="diamond">Ромб</option><option value="oval">Овал</option></select></label>
                    <label>Размер конца <input aria-label="Размер наконечника" type="range" min={4} max={24} value={singleSelected.arrowHeadSize??8} onChange={e=>commit(itemsRef.current.map(item=>item.id===singleSelected.id?{...item,arrowHeadSize:Number(e.target.value)}:item))}/><span>{singleSelected.arrowHeadSize??8}px</span></label></>}
                    <div className="lektrus-connector-context-extra"><button onClick={()=>{detachSelectedConnector();setContextMenu(null)}}>Отвязать</button></div>
                  </section>}
                  {singleSelected?.kind === "table" && !selectionLocked && canEditTable && <button onClick={() => { openTableEditor(singleSelected); setContextMenu(null); }}>Редактировать таблицу</button>}
                  {singleSelected?.kind === "formula" && !selectionLocked && <button onClick={() => { openFormulaEditor(singleSelected); setContextMenu(null); }}>Редактировать формулу</button>}
                  {singleSelected?.kind === "checklist" && !selectionLocked && <button onClick={() => { openChecklistEditor(singleSelected); setContextMenu(null); }}>Редактировать чек-лист</button>}
                  {singleSelected?.kind === "quiz" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (<>
                    <button onClick={() => { openQuizEditor(singleSelected); setContextMenu(null); }}>Редактировать мини-тест</button>
                    <button onClick={() => { toggleQuizReveal(singleSelected); setContextMenu(null); }}>{singleSelected.quizRevealed ? "Скрыть правильный ответ" : "Показать правильный ответ"}</button>
                    <button onClick={() => { resetQuizAnswer(singleSelected); setContextMenu(null); }}>Сбросить ответ</button>
                  </>)}
                  {singleSelected?.kind === "flashcard" && !selectionLocked && !structurallyLockedForStudent(singleSelected) && (<>
                    <button onClick={() => { openFlashcardEditor(singleSelected); setContextMenu(null); }}>Редактировать карточку</button>
                    <button onClick={() => { flipFlashcard(singleSelected); setContextMenu(null); }}>{singleSelected.flashcardFlipped ? "Показать вопрос" : "Показать ответ"}</button>
                  </>)}
                  {singleSelected?.kind === "pdf" && !selectionLocked && (<>
                    <button disabled={!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => { duplicateNextPdfPage(singleSelected); setContextMenu(null); }}>Следующая страница рядом</button>
                    <button disabled={!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => { spreadPdfPages(singleSelected, 3); setContextMenu(null); }}>Разложить до 3 страниц</button>
                    <button disabled={!pdfPageCount||(singleSelected.pdfPage??1)>=pdfPageCount} onClick={() => { spreadPdfPages(singleSelected, 5); setContextMenu(null); }}>Разложить до 5 страниц</button>
                  </>)}
                  {singleSelected?.kind === "comment" && !selectionLocked && (<>
                    <button onClick={() => { toggleSelectedCommentResolved(); setContextMenu(null); }}>{singleSelected.resolved ? "Открыть комментарий снова" : "Отметить решённым"}</button>
                    {singleSelected.commentTargetId && <button onClick={() => { detachSelectedComment(); setContextMenu(null); }}>Отвязать комментарий</button>}
                  </>)}
                  {singleSelected?.kind === "frame" && !selectionLocked && (
                    <>
                      <button onClick={() => { renameSelectedFrame(); setContextMenu(null); }}>Переименовать фрейм <span>F2</span></button>
                      <button onClick={() => { openFrameNotesEditor(singleSelected); setContextMenu(null); }}>Заметки к фрейму</button>
                      <button onClick={() => { selectFrameContents(); setContextMenu(null); }}>Выбрать содержимое фрейма</button>
                      <button onClick={() => { void exportItemsToPng("frame"); setContextMenu(null); }}>Экспортировать фрейм PNG</button>
                      <button onClick={() => { moveSelectedFrameInPresentation(-1); setContextMenu(null); }}>Раньше в показе</button>
                      <button onClick={() => { moveSelectedFrameInPresentation(1); setContextMenu(null); }}>Позже в показе</button>
                    </>
                  )}
                  <div className="context-separator" />
                  {selectedItems.length >= 2 && !selectionHasGroup && !selectionLocked && (
                    <button onClick={() => { groupSelected(); setContextMenu(null); }}>Сгруппировать <span>Ctrl+G</span></button>
                  )}
                  {selectionHasGroup && !selectionLocked && (
                    <button onClick={() => { ungroupSelected(); setContextMenu(null); }}>Разгруппировать <span>Ctrl+Shift+G</span></button>
                  )}
                  {canChangeObjectLocks&&selectedItems.some(isLockableBoardItem)&&<button onClick={() => { toggleLockSelected(); setContextMenu(null); }}>{selectionLocked ? "Разблокировать" : "Заблокировать"}</button>}
                  <div className="context-separator" />
                  <button disabled={selectionLocked||studentSelectionHasProtected()} onClick={() => { moveLayerStep(true); setContextMenu(null); }}>На слой вперёд <span>Ctrl+]</span></button>
                  <button disabled={selectionLocked||studentSelectionHasProtected()} onClick={() => { moveLayerStep(false); setContextMenu(null); }}>На слой назад <span>Ctrl+[</span></button>
                  <button disabled={selectionLocked||studentSelectionHasProtected()} onClick={() => { moveLayer(true); setContextMenu(null); }}>На передний план</button>
                  <button disabled={selectionLocked||studentSelectionHasProtected()} onClick={() => { moveLayer(false); setContextMenu(null); }}>На задний план</button>
                  {singleSelected?.kind !== "connector" && (
                    <>
                      <button disabled={selectionLocked} onClick={() => { rotateSelected(-90); setContextMenu(null); }}>Повернуть на 90° влево <span>Alt+←</span></button>
                      <button disabled={selectionLocked} onClick={() => { rotateSelected(90); setContextMenu(null); }}>Повернуть на 90° вправо <span>Alt+→</span></button>
                      <button disabled={selectionLocked} onClick={() => { resetRotationSelected(); setContextMenu(null); }}>Сбросить поворот</button>
                    </>
                  )}
                  <div className="context-separator" />
                  <button className="context-danger" disabled={selectionLocked} onClick={() => { deleteSelected(); setContextMenu(null); }}>Удалить <span>Delete</span></button>
                </>
              ) : (
                <>
                  <button disabled={!clipboard.current.length} onClick={() => { pasteClipboard(); setContextMenu(null); }}>Вставить <span>Ctrl+V</span></button>
                  <button disabled={!items.length} onClick={() => { fitToBounds(visualBoundsOf(itemsRef.current.filter((item) => !item.hidden))); setContextMenu(null); }}>Показать всю доску</button>
                  <button onClick={() => { setView({ x: 0, y: 0, zoom: 1 }); setContextMenu(null); }}>Масштаб 100%</button>
                </>
              )}
            </div>, document.body
          )}
          {(tool==="pen"||tool==="marker")&&!presentation&&!space&&!rightPointerActive&&!panning&&
            <div ref={inkCursorElement}
              className={`lektrus-ink-cursor ${tool==="marker"?"is-marker":"is-pen"} ${(tool==="marker"?markerWeight:weight)*view.zoom<=8?"is-fine":"is-wide"}`}
              aria-hidden="true"
              style={{transform:"translate3d(-1000px,-1000px,0)",visibility:"hidden",
                "--cursor-size":Math.max(1,(tool==="marker"?markerWeight:weight)*view.zoom)+"px",
                "--cursor-ink":tool==="marker"?markerColor:penColor,
                "--cursor-contrast":backgroundAppearance.foreground,
                "--cursor-outline":backgroundAppearance.outline} as CSSProperties}>
              <span className="lektrus-ink-cursor-footprint"/><span className="lektrus-ink-cursor-guide"/>
              <span className="lektrus-ink-cursor-center"/>
            </div>}
          {tool === "eraser" && (
            <div ref={eraserCursorElement} className="eraser-cursor" aria-hidden="true"
              style={{transform:"translate3d(-1000px,-1000px,0) translate(-50%,-50%)",
                width:eraserSize,height:eraserSize,visibility:"hidden",
                "--cursor-contrast":backgroundAppearance.foreground,
                "--cursor-outline":backgroundAppearance.outline} as CSSProperties}/>
          )}
          {marqueeRect&&<div className="lektrus-selection-marquee" aria-hidden="true"
            style={{left:marqueeRect.x,top:marqueeRect.y,
              width:marqueeRect.width,height:marqueeRect.height}}/>}
          {path.length > 0 && (
            <svg className="lasso-overlay">
              <polygon
                points={path
                  .map(
                    (p) =>
                      `${p.x * view.zoom + view.x},${p.y * view.zoom + view.y}`,
                  )
                  .join(" ")}
              />
            </svg>
          )}
        </section>
        <div className="coordinates">
          {selected.length
            ? selectionLocked
              ? `Выделено: ${selected.length} · объект заблокирован · разблокируйте для редактирования`
              : isCoarsePointer || Capacitor.isNativePlatform()
                ? `Выделено: ${selected.length} · перетащите для перемещения`
                : `Выделено: ${selected.length} · Alt+перетаскивание — копия · стрелки — сдвиг · Shift+стрелка — 10 px`
            : isCoarsePointer || Capacitor.isNativePlatform()
              ? `Сейчас: ${toolShortLabel[tool]} · два пальца — масштаб и перемещение`
              : `Сейчас: ${toolShortLabel[tool]} · ЛКМ — выделение областью · удерживать ПКМ — рука · ПКМ — меню`}
        </div>
        <div className="board-controls">
          <button aria-label="Уменьшить" title="Уменьшить" onClick={() => zoom(0.8)}><Icon name="zoom-out" size={16} /></button>
          <button
            className="zoom-value"
            onClick={() => setView({ x: 0, y: 0, zoom: 1 })}
            title="Вернуть масштаб 100%"
          >
            {Math.round(view.zoom * 100)}%
          </button>
          <button aria-label="Увеличить" title="Увеличить" onClick={() => zoom(1.25)}><Icon name="zoom-in" size={16} /></button>
          <span className="board-controls-separator" />
          {canEdit&&<><div className="lektrus-background-anchor">
          <button type="button" className={"grid-toggle lektrus-background-toggle"+(backgroundMenuOpen?" active":"")}
            aria-label="Настройки фона доски" aria-expanded={backgroundMenuOpen} aria-controls="lektrus-background-settings"
            onClick={()=>{setBackgroundMenuDetached(false);setBackgroundMenuOpen(open=>backgroundMenuDetached||!open)}} title="Фон доски: узор, цвет и прозрачность">
            <Icon name={visibleBoardBackground.mode==="dots"?"dots":visibleBoardBackground.mode==="grid"?"grid":"plain"} size={16}/>
          </button>
        {backgroundMenuOpen&&!backgroundMenuDetached&&backgroundSettingsPanel}
          </div>
          <button
            className={`snap-toggle ${snapEnabled ? "active" : ""}`}
            onClick={() => { setSnapEnabled((value) => !value); clearGuides(); }}
            aria-pressed={snapEnabled}
            aria-label={snapEnabled?"Привязка включена · отключить":"Привязка выключена · включить"}
            title={snapEnabled?"Привязка включена · Alt временно отключает":"Привязка выключена · нажмите, чтобы включить"}
          >
            <Icon name="snap" size={16} />
          </button></>}
          <button
            className="fit-button fit-all-button"
            aria-label="Показать всю доску"
            disabled={!items.length}
            onClick={() => fitToBounds(visualBoundsOf(itemsRef.current.filter((item) => !item.hidden)))}
            title="Показать всю доску"
          >
            <Icon name="fit" size={16} />
          </button>
          {canEdit&&<button
            className="fit-button fit-selection-button"
            aria-label="Приблизить выделение"
            disabled={!selectionBounds}
            onClick={() => fitToBounds(visualBoundsOf(selectedItems), 120)}
            title="Приблизить выделение"
          >
            <Icon name="select" size={16} />
          </button>}
        </div>
        {items.length > 0 && (
          <div className="minimap" role="region" aria-label="Навигатор доски">
            <div className="minimap-header">
              <span>Навигатор</span>
            </div>
            <div
              className="minimap-world"
              title="Нажмите или проведите по карте, чтобы переместиться по доске"
            >
              <svg ref={minimapSvg} className="minimap-canvas" viewBox={minimapViewBox(miniBounds)} preserveAspectRatio="xMidYMid meet"
                aria-label="Карта расположения объектов и видимой области доски"
                onPointerDown={e => {
                  if (!e.isPrimary || e.button !== 0) return;
                  e.preventDefault();
                  const current=viewerPendingPan.current??viewRef.current;
                  minimapDragExtent.current=minimapExtent(miniContentBounds,minimapViewport(current,boardViewportSize));
                  e.currentTarget.setPointerCapture(e.pointerId);
                  navigateMinimap(e);
                }}
                onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) navigateMinimap(e); }}
                onPointerUp={() => finishMinimap()}
                onPointerCancel={() => finishMinimap(true)}
                onLostPointerCapture={() => finishMinimap()}
              >
                <BoardMinimapMarkers objects={minimapObjects} selectedIds={selectedIds}/>
                {miniViewport && <rect ref={minimapFrame} className="minimap-viewport" {...miniViewport} vectorEffect="non-scaling-stroke" />}
              </svg>
            </div>
          </div>
        )}
      </main>
      {layoutEditing&&isAppAdmin&&new URLSearchParams(window.location.search).get("layout-preview")!=="1"&&<LektrusInterfaceStudio onClose={onBackToBoards}/>}
    </div>
  );
}


export type LegacyBoardProps=Omit<Parameters<typeof LegacyBoardApp>[0],"rollbackEditor">&{applicationRollback?:boolean};
type RollbackProps={rollbackGrant:LegacyRollbackGrant;editor:LegacyBoardProps;application?:true};

function FreshRollbackBoard({rollbackGrant,editor,application}:RollbackProps){
  const [prepared]=useState(()=>{
    const startedAt=performance.now();
    const transport=prepareLegacyRollback(rollbackGrant,editor.boardSummary.id,editor.authUser.id,
      window.location.hostname,crypto.randomUUID(),application?{origin:selfhostOrigin(),token:()=>applicationInkToken(editor.authUser.id)}:undefined,
      raw=>parseDocument(JSON.stringify(raw)));
    const document=parseDocument(JSON.stringify(rollbackGrant.document));
    return {transport,initial:{document,acknowledged:document,startedAt,documentReadyAt:performance.now()}};
  });
  return <LegacyBoardApp {...editor} demoMode={false} demoInitialDocument={undefined} selfhostMode={true}
    initialRemoteVersion={prepared.transport.version} initialPrepared={prepared.initial} rollbackEditor={prepared.transport}/>;
}

/** Normal authenticated route, never a fallback after a socket error.
 * The server has already released this native board. No grant travels in
 * the parent iframe payload, URL, shared socket or persisted draft. */
function ApplicationRollbackBoard(editor:LegacyBoardProps){
  const [grant,setGrant]=useState<LegacyRollbackGrant|null>(null);
  const [failed,setFailed]=useState(false);
  const [attempt,setAttempt]=useState(0);
  const {id:board}=editor.boardSummary,{id:actor}=editor.authUser;
  useEffect(()=>{
    const controller=new AbortController();
    setGrant(null);setFailed(false);
    void (async()=>{
      try{
        const origin=selfhostOrigin(),token=await applicationInkToken(actor);
        if(controller.signal.aborted)return;
        const response=await fetch(origin+"/api/v1/boards/"+encodeURIComponent(board)+"/legacy-rollback/entry",{
          method:"POST",headers:{Authorization:"Bearer "+token},cache:"no-store",credentials:"omit",redirect:"error",signal:controller.signal});
        if(!response.ok)throw Error("rollback_entry_denied");
        const raw=await response.json();
        if(controller.signal.aborted)return;
        if(raw.board!==board||raw.actor!==actor||cachedSelfhostSession()?.user.id!==actor||
          !Number.isSafeInteger(raw.epoch)||raw.epoch<1||!Number.isSafeInteger(raw.version)||raw.version<1||
          typeof raw.grant!=="string"||!(/^[a-f0-9]{64}$/).test(raw.grant)||!Array.isArray(raw.document?.items))
          throw Error("rollback_entry_invalid");
        setGrant({board,actor,epoch:raw.epoch,version:raw.version,document:raw.document,grant:raw.grant,token,apiOrigin:origin});
      }catch{if(!controller.signal.aborted)setFailed(true)}
    })();
    return()=>controller.abort();
  },[board,actor,attempt]);
  if(editor.globalRolePreview&&editor.globalRolePreview!=="actual")return <main role="alert">Откройте доску в фактической роли. <button onClick={editor.onBackToBoards}>К доскам</button></main>;
  if(failed)return <main role="alert">Не удалось получить разрешение на восстановленную доску. <button onClick={()=>setAttempt(n=>n+1)}>Повторить</button><button onClick={editor.onBackToBoards}>К доскам</button></main>;
  if(!grant||grant.board!==board||grant.actor!==actor)return <div role="status">Открываем восстановленную доску…</div>;
  return <div data-board-authority="legacy-rollback" style={{display:"contents"}}>
    <div role="status" style={{position:"fixed",bottom:4,left:8,zIndex:20,pointerEvents:"none"}}>Старый редактор · прежние очереди не отправляются. Проверьте несохранённые операции в меню.</div>
    <FreshRollbackBoard key={grant.grant} rollbackGrant={grant} editor={editor} application/>
  </div>;
}

/** A rollback editor mounts fresh state and a unique storage namespace, never
 * restores a previous draft or adopts a shared socket/pipeline capability.
 */
export default function BoardApp(props:LegacyBoardProps|RollbackProps){
  if("rollbackGrant" in props)return <FreshRollbackBoard key={props.rollbackGrant.grant} {...props}/>;
  if(props.applicationRollback)return <ApplicationRollbackBoard key={props.boardSummary.id+":"+props.authUser.id} {...props}/>;
  return <LegacyBoardApp {...props}/>;
}

