import React, { useEffect, useRef, useState, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import {
  Loader2,
  ChevronLeft,
  ChevronRight,
  ArrowLeft,
  Eraser,
  Download,
  X,
  Plus,
  Minus,
  Type,
  MousePointer,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { PDFDocument, rgb } from "pdf-lib";
import { saveAs } from "file-saver";

// The PDF.js library is loaded globally by a <script> tag in a real-world app,
// but since we must generate a single file, we'll simulate the import.
// In a proper React/Webpack setup, you would use:
// import * as pdfjsLib from 'pdfjs-dist';
// import { PDFWorker } from 'pdfjs-dist/build/pdf.worker.entry';

// --- Global PDF.js Setup (Simulated for Single File) ---
// This is required to make pdf.js work. Since we can't use node_modules or external scripts
// easily in a single file React component, this setup is simplified.
// For this to run in a real environment, you must load the PDF.js script and worker.
// We'll rely on the user adding the necessary CDN script tags for pdf.js to the main index.html.

declare const pdfjsLib: {
  getDocument: (data: string | Uint8Array | { data: Uint8Array }) => {
    promise: Promise<any>;
  };
  GlobalWorkerOptions: { workerSrc: string };
};

// Assuming pdf.js is loaded via CDN in index.html, we set the worker path here.
// In a real single-file app, you'd need the PDF.js scripts loaded in the outer HTML.
// For the purpose of this isolated React file, we assume 'pdfjsLib' exists globally.
// If you are using this in a context where external libraries are not loaded, this part won't work.

// Setting a fake worker source for compilation, as we rely on the host environment setup.
if (typeof pdfjsLib !== "undefined") {
  pdfjsLib.GlobalWorkerOptions.workerSrc =
    "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.4.120/pdf.worker.min.js";
}
// --- End PDF.js Setup ---

// Utility function to convert Base64 string (from session storage) to ArrayBuffer
const base64ToArrayBuffer = (base64: string): ArrayBuffer => {
  const binaryString = atob(base64);
  const len = binaryString.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binaryString.charCodeAt(i);
  }
  return bytes.buffer;
};

interface WhiteoutArea {
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
}

interface TextArea {
  x: number;
  y: number;
  width: number;
  height: number;
  page: number;
  text: string;
}

// Define the available modes
type EditorMode = "select" | "erase" | "text";

const GHOST_SIZE = 40; // your simple cube size

// --- New Types/Constants ---
type InteractionMode = "none" | "moving" | "resizing" | "drawing" | "deleting";
type ResizeHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw" | "none";

const HANDLE_SIZE = 8;
const TRASH_ICON_SIZE = 24;
const ZOOM_STEPS = 0.25;
// Add TEXT properties
const FONT_SIZE = 12; // Base font size in PDF-space (unscaled)
const FONT_NAME = "Helvetica"; // A standard PDF font

const Editor = () => {
  const navigate = useNavigate();
  const pdfViewerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const [pdfData, setPdfData] = useState<Uint8Array | null>(null);
  const [loading, setLoading] = useState(true);
  const [fileName, setFileName] = useState("Untitled Document");
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [whiteoutAreas, setWhiteoutAreas] = useState<WhiteoutArea[]>([]);
  const [pageInsertions, setPageInsertions] = useState<{
    [key: number]: number; // Key is insertion index, value is the count of blank pages
  }>({});
  const [ishandleMouseDown, setIsHandleMouseDown] = useState<boolean>(false);
  const [isTyping, setIsTyping] = useState<boolean>(false);
  const [startPoint, setStartPoint] = useState<{
    x: number;
    y: number;
    page: number;
  } | null>(null);
  // const [textBoxLocation, setTextBoxLocation] = useState<{
  //   x: number;
  //   y: number;
  //   page: number;
  // } | null>(null);
  const [zoomScale, setZoomScaleState] = useState<number>(1.0); // 1.0 = 100%
  const [prevScrollTop, setPrevScrollTop] = useState<number>(0); // Store scroll position before zoom
  const [textAreas, setTextAreas] = useState<TextArea[]>([]);
  const [editingTextAreaIndex, setEditingTextAreaIndex] = useState<
    number | null
  >(null); // Index of the text area currently being edited
  const [currTextArea, setCurrTextArea] = useState<TextArea | null>(null); // For moving/resizing reference

  const [selectedWhiteoutIndex, setSelectedWhiteoutIndex] = useState<
    number | null
  >(null);
  const [selectTextAreaindex, setSelectedTextAreaIndex] = useState<
    number | null
  >(null);
  const [hoveredWhiteoutIndex, setHoveredWhiteoutIndex] = useState<
    number | null
  >(null);
  const [hoveredTextAreaIndex, setHoveredTextAreaIndex] = useState<
    number | null
  >(null);
  const [interactionMode, setInteractionMode] =
    useState<InteractionMode>("drawing"); // 'drawing' or 'none' initially, will change on interaction
  const [resizeHandle, setResizeHandle] = useState<ResizeHandle>("none");
  const [originalWhiteout, setOriginalWhiteout] = useState<WhiteoutArea | null>(
    null
  ); // For moving/resizing reference
  const [originalTextArea, setOriginalTextArea] = useState<TextArea | null>(
    null
  ); // For moving/resizing reference
  const [interactionModeTextArea, setInteractionModeTextArea] =
    useState<InteractionMode>("drawing");
  // Mode State
  const [mode, setMode] = useState<EditorMode>("select"); // Default mode is 'select'
  const [inputText, setInputText] = useState<string>("");

  // Ref synchronization for event handlers
  const modeRef = useRef(mode);
  // const isErasingRef = useRef(isErasing);
  const startPointRef = useRef(startPoint);
  const editingTextAreaIndexRef = useRef(editingTextAreaIndex);
  // const textBoxLocationRef = useRef(textBoxLocation);
  const ishandleMouseDownRef = useRef(ishandleMouseDown);
  const isTypingRef = useRef(isTyping);
  const prevScrollTopRef = useRef(prevScrollTop);
  const whiteoutAreasRef = useRef(whiteoutAreas);
  const textAreasRef = useRef(textAreas);
  const selectedWhiteoutIndexRef = useRef(selectedWhiteoutIndex);
  const selectedTextAreaIndexRef = useRef(selectTextAreaindex);
  const currTextAreaRef = useRef(currTextArea);
  const originalWhiteoutRef = useRef(originalWhiteout);
  const originalTextAreaRef = useRef(originalTextArea);
  const hoveredWhiteoutIndexRef = useRef(hoveredWhiteoutIndex);
  const hoveredTextAreaIndexRef = useRef(hoveredTextAreaIndex);
  const interactionModeRef = useRef(interactionMode);
  const interactionModeTextAreaRef = useRef(interactionModeTextArea);
  const resizeHandleRef = useRef(resizeHandle);
  const currentPageRef = useRef(currentPage);
  const zoomScaleRef = useRef(zoomScale);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inputTextRef = useRef(inputText);

  const setEditorMode = (newMode: EditorMode) => {
    setMode(newMode);
  };

  useEffect(() => {
    startPointRef.current = startPoint;
  }, [startPoint]);

  useEffect(() => {
    ishandleMouseDownRef.current = ishandleMouseDown;
  }, [ishandleMouseDown]);

  useEffect(() => {
    isTypingRef.current = isTyping;
  }, [isTyping]);

  useEffect(() => {
    modeRef.current = mode;
    // console.log(modeRef.current);
  }, [mode]);

  useEffect(() => {
    selectedWhiteoutIndexRef.current = selectedWhiteoutIndex;
  }, [selectedWhiteoutIndex]);

  useEffect(() => {
    selectedTextAreaIndexRef.current = selectTextAreaindex;
  }, [selectTextAreaindex]);

  useEffect(() => {
    inputTextRef.current = inputText;
    // console.log(inputTextRef.current);
  }, [inputText]);

  useEffect(() => {
    editingTextAreaIndexRef.current = editingTextAreaIndex;
    console.log("editingTextAreaIndexRef.current:");
    console.log(editingTextAreaIndexRef.current);
  }, [editingTextAreaIndex]);

  useEffect(() => {
    originalWhiteoutRef.current = originalWhiteout;
  }, [originalWhiteout]);

  useEffect(() => {
    originalTextAreaRef.current = originalTextArea;
  }, [originalTextArea]);

  useEffect(() => {
    currTextAreaRef.current = currTextArea;
    console.log("currTextAreaRef.current:");
    console.log(currTextAreaRef.current);
  }, [currTextArea]);

  useEffect(() => {
    interactionModeRef.current = interactionMode;
  }, [interactionMode]);

  useEffect(() => {
    interactionModeTextAreaRef.current = interactionModeTextArea;
  }, [interactionModeTextArea]);

  useEffect(() => {
    resizeHandleRef.current = resizeHandle;
  }, [resizeHandle]);

  useEffect(() => {
    whiteoutAreasRef.current = whiteoutAreas;
  }, [whiteoutAreas]);

  useEffect(() => {
    hoveredWhiteoutIndexRef.current = hoveredWhiteoutIndex;
  }, [hoveredWhiteoutIndex]);

  useEffect(() => {
    hoveredTextAreaIndexRef.current = hoveredTextAreaIndex;
  }, [hoveredTextAreaIndex]);

  useEffect(() => {
    prevScrollTopRef.current = prevScrollTop;
  }, [prevScrollTop]);

  useEffect(() => {
    zoomScaleRef.current = zoomScale;
  }, [zoomScale]);

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  useEffect(() => {
    textAreasRef.current = textAreas;
    console.log(textAreasRef.current);
  }, [textAreas]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    console.log("In handKeyDown()");
    // Save on Enter (and prevent new line)
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      setTextAreas((prev) => {
        const updated = [...prev];
        updated[editingTextAreaIndex] = {
          ...updated[editingTextAreaIndex],
          text: inputTextRef.current,
        };
        return updated;
      });

      setEditingTextAreaIndex(null);
      setCurrTextArea(null);
      setInputText("");
    }
    // Cancel on Escape
    if (e.key === "Escape") {
      // onCancel();
      setEditingTextAreaIndex(null);
      setCurrTextArea(null);
      setInputText("");
    }
  };

  const drawWhiteout = useCallback(
    (canvas: HTMLCanvasElement, pageNumber: number) => {
      const context = canvas.getContext("2d");
      if (!context) return;

      context.clearRect(0, 0, canvas.width, canvas.height);

      whiteoutAreas
        .filter((a) => a.page === pageNumber)
        .forEach((area) => {
          // SCALE EVERYTHING
          const x = area.x * zoomScale;
          const y = area.y * zoomScale;
          const w = area.width * zoomScale;
          const h = area.height * zoomScale;

          const handleSize = HANDLE_SIZE * zoomScale;
          const halfHandle = handleSize / 2;
          const trashSize = TRASH_ICON_SIZE * zoomScale;
          const trashOffset = 5 * zoomScale;

          // Draw whiteout rectangle
          context.fillStyle = "white";
          context.fillRect(x, y, w, h);

          const areaIndex = whiteoutAreas.findIndex(
            (a) => a.page === pageNumber && a === area
          );

          // -------------------------
          // Selected whiteout overlay
          // -------------------------
          if (areaIndex === selectedWhiteoutIndex) {
            // BORDER
            context.strokeStyle = "#4F46E5";
            context.lineWidth = 2 * zoomScale;
            context.strokeRect(x, y, w, h);

            // HANDLES
            context.fillStyle = "#4F46E5";
            context.strokeStyle = "white";
            context.lineWidth = 1 * zoomScale;

            const handles = [
              { x: x, y: y }, // NW
              { x: x + w, y: y }, // NE
              { x: x, y: y + h }, // SW
              { x: x + w, y: y + h }, // SE
            ];

            handles.forEach((pt) => {
              context.fillRect(
                pt.x - halfHandle,
                pt.y - halfHandle,
                handleSize,
                handleSize
              );
              context.strokeRect(
                pt.x - halfHandle,
                pt.y - halfHandle,
                handleSize,
                handleSize
              );
            });

            // TRASH ICON
            const tx = x - trashSize / 2 - trashOffset;
            const ty = y - trashSize / 2 - trashOffset;

            context.beginPath();
            context.arc(tx, ty, trashSize / 2, 0, Math.PI * 2);
            context.fillStyle = "red";
            context.fill();

            // X text
            context.fillStyle = "white";
            context.font = `${trashSize * 0.7}px Arial`;
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.fillText("X", tx, ty);
          }

          // -------------------------
          // Hover overlay
          // -------------------------
          else if (areaIndex === hoveredWhiteoutIndex) {
            context.strokeStyle = "#4F46E5";
            context.lineWidth = 2 * zoomScale;
            context.setLineDash([5 * zoomScale, 5 * zoomScale]);
            context.strokeRect(x, y, w, h);
            context.setLineDash([]);
          }
        });
    },
    [whiteoutAreas, selectedWhiteoutIndex, hoveredWhiteoutIndex, zoomScale]
  );

  // Inside Editor.tsx
  const drawTextAreas = useCallback(
    (canvas: HTMLCanvasElement, pageNumber: number) => {
      const context = canvas.getContext("2d");
      if (!context) return;

      // CRITICAL: Clear the overlay canvas before drawing text areas
      // (Assuming whiteouts are drawn first/separately, or we clear all text drawing)
      // context.clearRect(0, 0, canvas.width, canvas.height);
      // NOTE: Since the main mousemove/mouseup handles clear the canvas, we assume
      // this is only for drawing finalized text on top.

      context.font = `${FONT_SIZE * zoomScale}px ${FONT_NAME}`;
      context.fillStyle = "black";
      context.textAlign = "left";
      context.textBaseline = "top";

      const handleSize = HANDLE_SIZE * zoomScale;
      const halfHandle = handleSize / 2;
      const trashSize = TRASH_ICON_SIZE * zoomScale;
      const trashOffset = 5 * zoomScale;

      textAreas
        .filter((a) => a.page === pageNumber)
        .forEach((area, index) => {
          const x = area.x * zoomScale;
          const y = area.y * zoomScale;
          const w = area.width * zoomScale;
          const h = area.height * zoomScale;

          // Draw the text
          context.fillText(area.text, x, y);

          // const areaIndex = whiteoutAreas.findIndex(
          //   (a) => a.page === pageNumber && a === area
          // );
          // Only draw if it's NOT the area currently being edited
          // if (index !== editingTextAreaIndex) {
          //   const x = area.x * zoomScale;
          //   const y = area.y * zoomScale;

          //   // Draw the text
          //   context.fillText(area.text, x, y);
          // }

          const areaIndex = textAreas.findIndex(
            (a) => a.page === pageNumber && a === area
          );
          if (areaIndex === selectTextAreaindex) {
            // BORDER
            context.strokeStyle = "#4F46E5";
            context.lineWidth = 2 * zoomScale;
            context.strokeRect(x, y, w, h);

            // HANDLES
            context.fillStyle = "#4F46E5";
            context.strokeStyle = "white";
            context.lineWidth = 1 * zoomScale;

            const handles = [
              { x: x, y: y }, // NW
              { x: x + w, y: y }, // NE
              { x: x, y: y + h }, // SW
              { x: x + w, y: y + h }, // SE
            ];

            handles.forEach((pt) => {
              context.fillRect(
                pt.x - halfHandle,
                pt.y - halfHandle,
                handleSize,
                handleSize
              );
              context.strokeRect(
                pt.x - halfHandle,
                pt.y - halfHandle,
                handleSize,
                handleSize
              );
            });

            // TRASH ICON
            const tx = x - trashSize / 2 - trashOffset;
            const ty = y - trashSize / 2 - trashOffset;

            context.beginPath();
            context.arc(tx, ty, trashSize / 2, 0, Math.PI * 2);
            context.fillStyle = "red";
            context.fill();

            // X text
            context.fillStyle = "white";
            context.font = `${trashSize * 0.7}px Arial`;
            context.textAlign = "center";
            context.textBaseline = "middle";
            context.fillText("X", tx, ty);
          } else if (areaIndex === hoveredTextAreaIndex) {
            context.strokeStyle = "#000000ff";
            context.lineWidth = 2 * zoomScale;
            context.setLineDash([5 * zoomScale, 5 * zoomScale]);
            context.strokeRect(x, y, w, h);
            // context.setLineDash([]);
            context.fillText(area.text, x, y);
          }
        });
    },
    [
      textAreas,
      currTextArea,
      editingTextAreaIndex,
      hoveredTextAreaIndex,
      zoomScale,
    ]
  );

  const handleScroll = useCallback(() => {
    if (!mainRef.current || !pdfViewerRef.current || loading || !numPages)
      return;

    const pages = Array.from(
      pdfViewerRef.current.querySelectorAll(".page-container")
    ) as HTMLDivElement[];

    setPrevScrollTop(
      Math.abs(pdfViewerRef.current.getBoundingClientRect().top)
    );
    console.log(Math.abs(pdfViewerRef.current.getBoundingClientRect().top));

    // const rect = pdfViewerRef.current.getBoundingClientRect();
    // console.log(rect.top);

    pages.forEach((page, index) => {
      const rect = page.getBoundingClientRect();
      const viewportHeight = window.innerHeight;

      const visibleHeight =
        Math.min(rect.bottom, viewportHeight) - Math.max(rect.top, 0);

      if (visibleHeight > viewportHeight * 0.5) {
        setCurrentPage(index + 1);
      }
    });
  }, [loading, numPages]);

  const goToPage = (page: number) => {
    if (!pdfViewerRef.current) return;

    const pages = pdfViewerRef.current.querySelectorAll(".page-container");
    const target = pages[page - 1] as HTMLElement;

    if (!target) return;

    const rect = target.getBoundingClientRect();
    console.log(rect.top);
    const offsetY = window.scrollY + rect.top - 99; // adjust offset (40px, etc.)

    console.log(offsetY);

    window.scrollTo({
      top: offsetY,
      behavior: "smooth",
    });
  };

  const zoomIn = () => {
    setZoomScaleState((prevScale) => Math.min(prevScale + ZOOM_STEPS, 3.0)); // Max 300%
  };

  const zoomOut = () => {
    setZoomScaleState((prevScale) => Math.max(prevScale - ZOOM_STEPS, 0.5)); // Min 50%
  };

  // Function to handle the insertion of a new blank page
  const handleInsertPage = useCallback(
    async (insertIndex: number) => {
      // Increment the count of blank pages at this insertion slot
      setPageInsertions((prev) => ({
        ...prev,
        [insertIndex]: (prev[insertIndex] || 0) + 1,
      }));

      // Update total page count to trigger general re-render
      setNumPages((prev) => prev + 1);
      toast.success(
        `Blank page scheduled for insertion at position ${insertIndex}.`
      );

      // if (pdfData) {
      //   // Force re-render of the PDF structure with the new page count and insertions
      //   renderPdf(pdfData);
      // }
    },
    [pdfData]
  );

  // 2. PDF Rendering Logic (MODIFIED to include insertion buttons and placeholders)
  const renderPdf = useCallback(
    async (pdfBytes: Uint8Array) => {
      if (!pdfViewerRef.current) return;

      pdfViewerRef.current.innerHTML = "";

      if (typeof pdfjsLib === "undefined") {
        console.error("PDF.js library is not loaded.");
        pdfViewerRef.current.innerHTML =
          "<p class='text-red-500 p-8'>Error: PDF viewer library not found.</p>";
        return;
      }

      setLoading(true);

      try {
        const pdfDoc = await pdfjsLib.getDocument({ data: pdfBytes }).promise;
        const originalNumPages = pdfDoc.numPages;
        const totalPages =
          originalNumPages + Object.keys(pageInsertions).length;
        setNumPages(totalPages);

        const viewer = pdfViewerRef.current;

        // originalPageCounter tracks the index of the original pages (1 to N)
        let originalPageCounter = 0;

        // Loop from 1 to totalPages + 1 (to account for all buttons and content)
        for (let i = 1; i <= totalPages + 1; i++) {
          // --- 1. INSERT PAGE BUTTON (Before the content at position i) ---
          const insertButton = document.createElement("div");
          insertButton.className =
            "flex justify-center py-4 px-4 max-w-7xl mx-auto";
          insertButton.innerHTML = `
            <button id="insert-btn-${i}" class="flex items-center">
              <svg xmlns="http://www.w3.org/2000/svg" class="w-7 h-7 mr-2"
                    width="24" height="24" viewBox="0 0 24 24" fill="none"
                    stroke="white" stroke-width="2"
                    stroke-linecap="round" stroke-linejoin="round">
                <line x1="12" y1="5" x2="12" y2="19"></line>
                <line x1="5" y1="12" x2="19" y2="12"></line>
              </svg>
            </button>
            `;

          viewer.appendChild(insertButton);

          // Add event listener (using the current loop index i as the insertion point)
          const buttonElement = insertButton.querySelector(
            `#insert-btn-${i}`
          ) as HTMLButtonElement;
          if (buttonElement) {
            // Note: The click handler must be assigned dynamically, outside of JSX
            buttonElement.onclick = () => handleInsertPage(i);
          }

          // console.log(pageInsertions);

          // --- 2. RENDER PAGE CONTENT (Blank or Original) ---
          if (i > totalPages) {
            // This is the end of the loop, no more content to render
            break;
          }

          if (pageInsertions[i]) {
            // Found a BLANK PAGE at insertion point i
            const pageContainer = document.createElement("div");
            pageContainer.className =
              "page-container relative mx-auto bg-white border border-gray-300 shadow-md flex items-center justify-center";

            // Set a default size (Letter size)
            const BLANK_PAGE_WIDTH = 612 * zoomScaleRef.current;
            const BLANK_PAGE_HEIGHT = 792 * zoomScaleRef.current;
            pageContainer.style.width = `${BLANK_PAGE_WIDTH}px`;
            pageContainer.style.height = `${BLANK_PAGE_HEIGHT}px`;
            pageContainer.style.marginBottom = "1.5rem"; // Add spacing

            // --- START: NEW CANVAS LOGIC FOR BLANK PAGE ---

            // 1. Base Canvas (to define bounds and draw white BG/label if desired)
            const pdfCanvas = document.createElement("canvas");
            pdfCanvas.id = `pdf-page-${i}`;
            pdfCanvas.className = "pdf-page";
            pdfCanvas.width = BLANK_PAGE_WIDTH;
            pdfCanvas.height = BLANK_PAGE_HEIGHT;

            // Draw white background on the base canvas (Optional, but good practice)
            const context = pdfCanvas.getContext("2d");
            if (context) {
              context.fillStyle = "white";
              context.fillRect(0, 0, BLANK_PAGE_WIDTH, BLANK_PAGE_HEIGHT);
              // Optional: Draw a "BLANK PAGE" label
              context.fillStyle = "rgba(0, 0, 0, 0.2)";
              context.font = "30px Arial";
              context.textAlign = "center";
              context.textBaseline = "middle";
              // context.fillText(
              //   "BLANK PAGE",
              //   BLANK_PAGE_WIDTH / 2,
              //   BLANK_PAGE_HEIGHT / 2
              // );
            }

            // 2. Overlay Canvas (Crucial for interaction)
            const overlayCanvas = document.createElement("canvas");
            overlayCanvas.id = `overlay-page-${i}`;
            overlayCanvas.className =
              "overlay-canvas absolute top-0 left-0 z-10";
            overlayCanvas.width = BLANK_PAGE_WIDTH;
            overlayCanvas.height = BLANK_PAGE_HEIGHT;

            // 3. Attach mouse handlers
            overlayCanvas.addEventListener("mousedown", (e) =>
              handleMouseDown(
                e as unknown as React.MouseEvent<HTMLCanvasElement>,
                i
              )
            );
            overlayCanvas.addEventListener("mousemove", (e) =>
              handleMouseMove(
                e as unknown as React.MouseEvent<HTMLCanvasElement>,
                i
              )
            );
            overlayCanvas.addEventListener("mouseup", (e) =>
              handleMouseUp(
                e as unknown as React.MouseEvent<HTMLCanvasElement>,
                i
              )
            );

            // 4. Append
            pageContainer.appendChild(pdfCanvas);
            pageContainer.appendChild(overlayCanvas);
            viewer.appendChild(pageContainer);

            // Initial draw of existing whiteouts/text (even if blank, in case of edits)
            drawWhiteout(overlayCanvas, i);
            drawTextAreas(overlayCanvas, i);

            // --- END: NEW CANVAS LOGIC FOR BLANK PAGE ---

            // Since this is a blank page, the originalPageCounter does NOT increment.
            continue;
          }

          // If no blank page insertion, render the NEXT ORIGINAL PDF PAGE
          originalPageCounter++;

          const page = await pdfDoc.getPage(originalPageCounter);

          const viewport = page.getViewport({ scale: zoomScaleRef.current });

          // 1. Create a page container
          const pageContainer = document.createElement("div");
          pageContainer.className = "page-container relative mx-auto";
          pageContainer.style.width = `${viewport.width}px`;
          pageContainer.style.height = `${viewport.height}px`;
          pageContainer.style.marginBottom = "1.5rem"; // Add spacing

          // 2. Base Canvas (for PDF content)
          const pdfCanvas = document.createElement("canvas");
          pdfCanvas.id = `pdf-page-${i}`; // ID is based on sequential page index 'i' (1, 2, 3...)
          pdfCanvas.className = "pdf-page";
          const context = pdfCanvas.getContext("2d");

          if (context) {
            pdfCanvas.width = viewport.width;
            pdfCanvas.height = viewport.height;

            await page.render({
              canvasContext: context,
              viewport: viewport,
            }).promise;
          }

          // 3. Overlay Canvas
          const overlayCanvas = document.createElement("canvas");
          overlayCanvas.id = `overlay-page-${i}`;
          overlayCanvas.className = "overlay-canvas absolute top-0 left-0 z-10";
          overlayCanvas.width = viewport.width;
          overlayCanvas.height = viewport.height;

          // Attach mouse handlers to the OVERLAY canvas (using sequential index 'i')
          overlayCanvas.addEventListener("mousedown", (e) =>
            handleMouseDown(
              e as unknown as React.MouseEvent<HTMLCanvasElement>,
              i
            )
          );
          overlayCanvas.addEventListener("mousemove", (e) =>
            handleMouseMove(
              e as unknown as React.MouseEvent<HTMLCanvasElement>,
              i
            )
          );
          overlayCanvas.addEventListener("mouseup", (e) =>
            handleMouseUp(
              e as unknown as React.MouseEvent<HTMLCanvasElement>,
              i
            )
          );

          pageContainer.appendChild(pdfCanvas);
          pageContainer.appendChild(overlayCanvas);
          viewer.appendChild(pageContainer);

          // Initial draw of existing whiteouts/text
          drawWhiteout(overlayCanvas, i);
          drawTextAreas(overlayCanvas, i);
        }

        window.scrollTo({
          top: window.scrollY + prevScrollTopRef.current,
          behavior: "smooth",
        });
      } catch (pdfErr) {
        console.error("PDF Rendering Error:", pdfErr);
        if (pdfViewerRef.current) {
          pdfViewerRef.current.innerHTML =
            "<p class='text-red-500 p-8'>Failed to render PDF. It might be corrupted or the library failed to load.</p>";
        }
      } finally {
        setLoading(false);
      }
    },
    [setNumPages, pageInsertions, drawWhiteout, drawTextAreas, handleInsertPage]
  );

  // 1. Initial Load & Data Retrieval
  useEffect(() => {
    const base64 = sessionStorage.getItem("pdfFile");
    const name = sessionStorage.getItem("pdfFileName");

    // console.log(base64);

    if (!base64) {
      // If no file is found, redirect back to upload page
      navigate("/");
      return;
    }

    try {
      const arrayBuffer = base64ToArrayBuffer(base64);
      // console.log(arrayBuffer);

      setPdfData(new Uint8Array(arrayBuffer));
      setFileName(name || "Uploaded PDF");
    } catch (error) {
      console.error("Error processing PDF data:", error);
      sessionStorage.removeItem("pdfFile");
      navigate("/");
    } finally {
      setLoading(false);
    }
  }, [navigate]);

  useEffect(() => {
    const id = `overlay-page-${currentPageRef.current}`;
    const currentCanvas = document.getElementById(
      id
    ) as HTMLCanvasElement | null;

    if (!currentCanvas) return;

    const context = currentCanvas.getContext("2d");
    if (!context) return;

    if (mode === "text") return;

    // Make sure canvas has non-zero size
    const { width, height } = currentCanvas;
    if (width === 0 || height === 0) {
      console.warn("Canvas size is zero, cannot clear");
      return;
    }

    context.clearRect(0, 0, width, height);
  }, [mode, currentPage]);

  const zoomPercentage = Math.round(zoomScale * 100);

  useEffect(() => {
    if (!pdfViewerRef || !currTextArea) {
      console.log("returning");
      return;
    }
    // console.log("currTextArea");
    // console.log(currTextArea);

    // 1. Find the specific page container element (where the canvas is)
    const pageContainer = pdfViewerRef.current.querySelector(
      `.page-container:nth-child(${currTextArea.page})`
    ) as HTMLElement;

    if (pageContainer) {
      // 2. Get the position of the page container relative to its *parent* (pdfViewerRef)
      // For a static layout, offsetTop/Left of the pageContainer works as the base.
      const containerTop = pageContainer.offsetTop;
      const containerLeft = pageContainer.offsetLeft;

      // 3. Calculate the scaled PDF position
      const x = currTextArea.x * zoomScaleRef.current;
      const y = currTextArea.y * zoomScaleRef.current;

      // 4. Get the overlay DOM element
      const overlay = inputRef.current?.parentElement;
      if (overlay) {
        // Set the overlay position: Page container offset + scaled text area offset
        // This positions the overlay correctly within the pdfViewerRef div.
        overlay.style.top = `${containerTop + y}px`;
        overlay.style.left = `${containerLeft + x}px`;

        // CRITICAL: Ensure the parent div has position: relative or position: absolute
        // The pdfViewerRef div in your JSX is the parent and should be the positioning context.
      }
    }

    // Focus on the input when it mounts
    if (inputRef.current) {
      inputRef.current.focus();
    }
  }, [currTextArea, zoomScale, pdfViewerRef]);

  // Scroll Logic to navigate between pages**
  useEffect(() => {
    if (pdfData && !loading) {
      const pageElement = document.getElementById(`pdf-page-${currentPage}`);
      if (pageElement) {
        // Use mainRef.current instead of querying the DOM
        const mainContent = mainRef.current;
        if (mainContent) {
          // Calculate scroll position: page's top position relative to the scrollable container's top.
          // Subtract a small offset (e.g., 20px) to give a bit of padding from the header.
          mainContent.scrollTo({
            // pageElement.offsetTop is relative to its scrollable parent (mainContent)
            top: pageElement.offsetTop - 20,
            behavior: "smooth",
          });
          // console.log("done");
        }
      }
    }
  }, [currentPage, pdfData, loading]); // Added mainRef.current to the dependency array

  useEffect(() => {
    if (pdfViewerRef.current) {
      const canvases = pdfViewerRef.current.querySelectorAll(".overlay-canvas");
      canvases.forEach((canvas) => {
        const pageNumber = parseInt(canvas.id.split("-")[2], 10);
        drawWhiteout(canvas as HTMLCanvasElement, pageNumber);
        // Also redraw text areas
        drawTextAreas(canvas as HTMLCanvasElement, pageNumber);
      });
    }
  }, [whiteoutAreas, textAreas, mode, zoomScale, drawWhiteout, drawTextAreas]);

  // useEffect(() => {
  //   if (pdfViewerRef.current) {
  //     const canvases = pdfViewerRef.current.querySelectorAll(".overlay-canvas");
  //     canvases.forEach((canvas) => {
  //       const pageNumber = parseInt(canvas.id.split("-")[2], 10);
  //       // drawWhiteout(canvas as HTMLCanvasElement, pageNumber);
  //       // Also redraw text areas
  //       drawTextAreas(canvas as HTMLCanvasElement, pageNumber);
  //     });
  //   }
  // }, [textAreas, mode, drawTextAreas]);

  useEffect(() => {
    if (pdfData) {
      renderPdf(pdfData);
    }
  }, [pdfData, renderPdf, zoomScale]);

  useEffect(() => {
    // console.log(mainRef.current);
    const container = mainRef.current;
    if (!container) {
      // console.log("returning");
      return;
    }

    // Use the memoized handleScroll
    // container.addEventListener("scroll", handleScroll);
    window.addEventListener("scroll", handleScroll);

    // Cleanup function: remove the event listener
    return () => container.removeEventListener("scroll", handleScroll);
  }, [handleScroll]);

  // useEffect(() => {
  //   if (!pdfViewerRef.current) return;

  //   const observer = new IntersectionObserver(
  //     (entries) => {
  //       entries.forEach((entry) => {
  //         if (entry.isIntersecting) {
  //           const index = Number(entry.target.getAttribute("data-page-index"));
  //           console.log(index);
  //           setCurrentPage(index + 1);
  //           console.log(currentPageRef.current);
  //         }
  //       });
  //     },
  //     { threshold: 0.5 } // 50% visible
  //   );

  //   const pages = pdfViewerRef.current.querySelectorAll(".page-container");
  //   pages.forEach((page, index) => {
  //     page.setAttribute("data-page-index", String(index));
  //     observer.observe(page);
  //   });

  //   return () => observer.disconnect();
  // }, [pdfViewerRef, numPages]);

  /** Checks if a point (x, y) is inside a TextArea. */
  const isPointInTextArea = (x: number, y: number, area: TextArea): boolean => {
    const ax = area.x * zoomScaleRef.current;
    const ay = area.y * zoomScaleRef.current;
    const aw = area.width * zoomScaleRef.current;
    const ah = area.height * zoomScaleRef.current;

    return x >= ax && x <= ax + aw && y >= ay && y <= ay + ah;
  };

  /** Finds the index of the top-most WhiteoutArea at point (x, y) on a given page. */
  const getHoveredTextAreaIndex = (
    x: number,
    y: number,
    pageNumber: number
  ): number | null => {
    const pageTextAreas = textAreasRef.current.filter(
      (a) => a.page === pageNumber
    );

    // Iterate backwards (top-most first)
    for (let i = pageTextAreas.length - 1; i >= 0; i--) {
      const area = pageTextAreas[i];
      if (isPointInTextArea(x, y, area)) {
        // Find the *true* index in the global `whiteoutAreas` array
        const globalIndex = textAreasRef.current.findIndex((a) => a === area);
        return globalIndex;
      }
    }
    return null;
  };

  /** Checks if a point (x, y) is inside a WhiteoutArea. */
  const isPointInWhiteout = (
    x: number,
    y: number,
    area: WhiteoutArea
  ): boolean => {
    const ax = area.x * zoomScaleRef.current;
    const ay = area.y * zoomScaleRef.current;
    const aw = area.width * zoomScaleRef.current;
    const ah = area.height * zoomScaleRef.current;

    return x >= ax && x <= ax + aw && y >= ay && y <= ay + ah;
  };

  /** Finds the index of the top-most WhiteoutArea at point (x, y) on a given page. */
  const getHoveredWhiteoutIndex = (
    x: number,
    y: number,
    pageNumber: number
  ): number | null => {
    const pageWhiteouts = whiteoutAreasRef.current.filter(
      (a) => a.page === pageNumber
    );

    // Iterate backwards (top-most first)
    for (let i = pageWhiteouts.length - 1; i >= 0; i--) {
      const area = pageWhiteouts[i];
      if (isPointInWhiteout(x, y, area)) {
        // Find the *true* index in the global `whiteoutAreas` array
        const globalIndex = whiteoutAreasRef.current.findIndex(
          (a) => a === area
        );
        return globalIndex;
      }
    }
    return null;
  };

  /** Checks if a point (x, y) is over a resize handle. */
  const getResizeHandleAtPoint = (
    x: number,
    y: number,
    area: WhiteoutArea
  ): ResizeHandle => {
    const ax = area.x * zoomScaleRef.current;
    const ay = area.y * zoomScaleRef.current;
    const aw = area.width * zoomScaleRef.current;
    const ah = area.height * zoomScaleRef.current;

    const handleSize = HANDLE_SIZE * zoomScaleRef.current;
    const half = handleSize / 2;

    const handles = {
      nw: { x: ax - half, y: ay - half },
      ne: { x: ax + aw - half, y: ay - half },
      sw: { x: ax - half, y: ay + ah - half },
      se: { x: ax + aw - half, y: ay + ah - half },
    };

    for (const [handle, pos] of Object.entries(handles)) {
      if (
        x >= pos.x &&
        x <= pos.x + handleSize &&
        y >= pos.y &&
        y <= pos.y + handleSize
      ) {
        return handle as ResizeHandle;
      }
    }

    return "none";
  };

  /** Checks if a point (x, y) is over the trash icon. */
  const isPointInTrashIcon = (
    x: number,
    y: number,
    area: WhiteoutArea
  ): boolean => {
    const ax = area.x * zoomScaleRef.current;
    const ay = area.y * zoomScaleRef.current;

    const trashSize = TRASH_ICON_SIZE * zoomScaleRef.current;
    const offset = 5 * zoomScaleRef.current;

    const tx = ax - trashSize - offset;
    const ty = ay - trashSize - offset;

    return x >= tx && x <= tx + trashSize && y >= ty && y <= ty + trashSize;
  };

  const isPointInTrashIconTextArea = (
    x: number,
    y: number,
    area: TextArea
  ): boolean => {
    const ax = area.x * zoomScaleRef.current;
    const ay = area.y * zoomScaleRef.current;

    const trashSize = TRASH_ICON_SIZE * zoomScaleRef.current;
    const offset = 5 * zoomScaleRef.current;

    const tx = ax - trashSize - offset;
    const ty = ay - trashSize - offset;

    return x >= tx && x <= tx + trashSize && y >= ty && y <= ty + trashSize;
  };

  // --- End Hit Testing ---

  // --- Drawing Logic ---

  const handleMouseDown = (
    e: React.MouseEvent<HTMLCanvasElement>,
    pageNumber: number
  ) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;

    if (modeRef.current == "text") {
      // 1. Deselect any existing whiteouts
      setSelectedWhiteoutIndex(null);
      // setSelectedTextAreaIndex(null); // <--- Add this
      // setInteractionMode("none"); // <--- Add this

      // 2. Prevent creating a new text box if one is already open for editing
      if (editingTextAreaIndexRef.current !== null) return;

      // Convert screen coordinates (x, y) to unscaled PDF coordinates
      const x_unscaled = x / zoomScaleRef.current;
      const y_unscaled = y / zoomScaleRef.current;

      const newIndex = textAreasRef.current.length; // Use the Ref for the current length
      console.log("newIndex");
      console.log(newIndex);
      setEditingTextAreaIndex(newIndex);
      // console.log(editingTextAreaIndexRef.current);
      // console.log(editingTextAreaIndex);

      // 3. Create a new text area and immediately enter edit mode
      const newArea: TextArea = {
        x: x_unscaled, // Store UN-scaled X
        y: y_unscaled, // Store UN-scaled Y
        width: GHOST_SIZE / zoomScaleRef.current,
        height: FONT_SIZE / zoomScaleRef.current + 4,
        page: pageNumber,
        text: "",
      };

      setTextAreas((prev) => [...prev, newArea]);
      // textAreas.length correctly points to the index of the newly added item
      setCurrTextArea(newArea);
      setIsTyping(true);
      // console.log(newIndex);
      return;
    } else if (modeRef.current == "erase") {
      // const x = e.clientX - rect.left;
      // const y = e.clientY - rect.top;
      setIsHandleMouseDown(true);

      setStartPoint({ x, y, page: pageNumber });
      return;
    } else {
      // const x = e.clientX - rect.left;
      // const y = e.clientY - rect.top;
      setStartPoint({ x, y, page: pageNumber });
      console.log("in else");
      const pageWhiteouts = whiteoutAreasRef.current.filter(
        (a) => a.page === pageNumber
      );
      const pageTextAreas = textAreasRef.current.filter(
        (a) => a.page === pageNumber
      );
      console.log(pageWhiteouts);

      for (let i = pageWhiteouts.length - 1; i >= 0; i--) {
        const area = pageWhiteouts[i];
        // Find the *true* index in the global `whiteoutAreas` array
        const globalIndex = whiteoutAreasRef.current.findIndex(
          (a) => a === area
        );

        if (isPointInWhiteout(x, y, area)) {
          console.log("Point in whiteout area.");
          console.log(globalIndex);
          setSelectedWhiteoutIndex(globalIndex);
          setOriginalWhiteout(area); // Save original for reference
          setInteractionMode("moving");
          return;
        }

        if (
          globalIndex === selectedWhiteoutIndexRef.current &&
          isPointInTrashIcon(x, y, area)
        ) {
          // We handle deletion in mouseUp to prevent accidental drag
          console.log("clicked to delete.");
          setInteractionMode("deleting");
          setOriginalWhiteout(area); // Save original for reference
          return;
        }

        const handle = getResizeHandleAtPoint(x, y, area);
        if (handle !== "none") {
          setSelectedWhiteoutIndex(globalIndex);
          setResizeHandle(handle);
          setOriginalWhiteout(area); // Save original for reference
          setInteractionMode("resizing");
          return;
        }
      }

      for (let i = pageTextAreas.length - 1; i >= 0; i--) {
        const area = pageTextAreas[i];
        // Find the *true* index in the global `whiteoutAreas` array
        const globalIndex = textAreasRef.current.findIndex((a) => a === area);

        if (isPointInTextArea(x, y, area)) {
          console.log("Point in text area.");
          console.log(globalIndex);
          setSelectedTextAreaIndex(globalIndex);
          setOriginalTextArea(area); // Save original for reference
          setInteractionModeTextArea("moving");
          return;
        }

        if (
          globalIndex === selectedTextAreaIndexRef.current &&
          isPointInTrashIconTextArea(x, y, area)
        ) {
          // We handle deletion in mouseUp to prevent accidental drag
          console.log("clicked to delete.");
          setInteractionModeTextArea("deleting");
          setOriginalTextArea(area); // Save original for reference
          return;
        }
      }
    }

    // 2. If no existing whiteout/handle was hit, deselect and start DRAWING a new one
    setSelectedWhiteoutIndex(null);
    setOriginalWhiteout(null);
    setSelectedTextAreaIndex(null);
    setOriginalTextArea(null);
    setResizeHandle("none");
    setInteractionMode("drawing");
    setInteractionModeTextArea("drawing");
  };

  const handleMouseMove = (
    e: React.MouseEvent<HTMLCanvasElement>,
    pageNumber: number
  ) => {
    const canvas = e.currentTarget; // This is the OVERLAY canvas
    const rect = canvas.getBoundingClientRect();
    const currentX = e.clientX - rect.left;
    const currentY = e.clientY - rect.top;
    const context = canvas.getContext("2d");
    const startPoint = startPointRef.current;

    // drawTextAreas(canvas, pageNumber);

    if (!context) return; // Safety check

    // 1. CRITICAL: Clear and redraw permanent elements first
    // context.clearRect(0, 0, canvas.width, canvas.height);
    // drawWhiteout(canvas, pageNumber); // Redraw existing whiteouts
    // drawTextAreas(canvas, pageNumber); // <--- ADD THIS LINE

    if (modeRef.current == "text") {
      // if (!context) return;

      // if (isTypingRef.current == true) return;

      // console.log(is);
      context.clearRect(0, 0, canvas.width, canvas.height);

      // clear the overlay
      // context.clearRect(0, 0, canvas.width, canvas.height);

      const half = GHOST_SIZE / 2;

      // ghost fill
      context.fillStyle = "rgba(0, 120, 250, 0.15)";
      context.fillRect(
        currentX - half,
        currentY - half,
        GHOST_SIZE,
        GHOST_SIZE
      );

      // ghost border
      context.strokeStyle = "rgba(0, 120, 250, 0.6)";
      context.lineWidth = 1.5;
      context.strokeRect(
        currentX - half,
        currentY - half,
        GHOST_SIZE,
        GHOST_SIZE
      );

      return;
    } else if (modeRef.current == "erase") {
      // context.clearRect(0, 0, canvas.width, canvas.height);

      if (!startPointRef.current) return;

      // const pageNumber = startPoint.page;

      const x = Math.min(startPoint.x, currentX);
      const y = Math.min(startPoint.y, currentY);
      const width = Math.abs(currentX - startPoint.x);
      const height = Math.abs(currentY - startPoint.y);

      const ghostRect = { x, y, width, height };
      // const context = canvas.getContext("2d");
      // if (!context) return;

      // 1. Clear the overlay canvas to erase the previous ghost frame
      context.clearRect(0, 0, canvas.width, canvas.height);

      // 2. Re-draw all permanent whiteouts for this page
      // The drawWhiteout function already clears the canvas, so calling it here
      // ensures only permanent whiteouts are drawn before the ghost.
      // drawWhiteout(canvas, pageNumber);

      // 3. Draw the temporary 'ghost' rectangle on top
      context.strokeStyle = "rgba(0, 0, 0, 0.5)"; // Border
      context.lineWidth = 2;
      context.fillStyle = "rgba(255, 255, 255, 0.6)"; // Semi-transparent white fill

      context.fillRect(
        ghostRect.x,
        ghostRect.y,
        ghostRect.width,
        ghostRect.height
      );
      context.strokeRect(
        ghostRect.x,
        ghostRect.y,
        ghostRect.width,
        ghostRect.height
      );
      return;
    } else {
      // --- SELECT MODE (HOVER LOGIC) ---
      // This logic will run constantly when the mouse moves over a page and mode is "select"
      const newHoverIndex = getHoveredWhiteoutIndex(
        currentX,
        currentY,
        pageNumber
      );

      const newHoverIndexTextArea = getHoveredTextAreaIndex(
        currentX,
        currentY,
        pageNumber
      );

      // Only update state if the hovered index has actually changed
      if (newHoverIndex !== hoveredWhiteoutIndexRef.current) {
        setHoveredWhiteoutIndex(newHoverIndex);

        // CRITICAL: Force a redraw of *all* pages to clear the hover on the old page/area
        // In a complex app, you'd only redraw the affected page(s).
        // For simplicity in this single-file component, we'll just re-render the one page.
        // If you were hovering off an area on one page and onto an area on another, this would fail.
        // A full re-render of the relevant page is needed here.
        // Since we don't have the context to force re-render, we'll rely on the state change (hoveredWhiteoutIndex)
        // triggering an effect that redraws the specific canvas.
        if (newHoverIndex !== null) {
          const newPageCanvas = document.getElementById(
            `overlay-page-${whiteoutAreasRef.current[newHoverIndex].page}`
          ) as HTMLCanvasElement;
          if (newPageCanvas) {
            drawWhiteout(
              newPageCanvas,
              whiteoutAreasRef.current[newHoverIndex].page
            );
          }
        }

        // Also redraw the page you just left (if any)
        if (hoveredWhiteoutIndexRef.current !== null) {
          const oldPageCanvas = document.getElementById(
            `overlay-page-${
              whiteoutAreasRef.current[hoveredWhiteoutIndexRef.current].page
            }`
          ) as HTMLCanvasElement;
          if (oldPageCanvas) {
            drawWhiteout(
              oldPageCanvas,
              whiteoutAreasRef.current[hoveredWhiteoutIndexRef.current].page
            );
          }
        }
      }

      if (newHoverIndexTextArea !== hoveredTextAreaIndexRef.current) {
        setHoveredTextAreaIndex(newHoverIndexTextArea);

        // CRITICAL: Force a redraw of *all* pages to clear the hover on the old page/area
        // In a complex app, you'd only redraw the affected page(s).
        // For simplicity in this single-file component, we'll just re-render the one page.
        // If you were hovering off an area on one page and onto an area on another, this would fail.
        // A full re-render of the relevant page is needed here.
        // Since we don't have the context to force re-render, we'll rely on the state change (hoveredWhiteoutIndex)
        // triggering an effect that redraws the specific canvas.
        if (newHoverIndexTextArea !== null) {
          const newPageCanvas = document.getElementById(
            `overlay-page-${textAreasRef.current[newHoverIndexTextArea].page}`
          ) as HTMLCanvasElement;
          if (newPageCanvas) {
            drawWhiteout(
              newPageCanvas,
              textAreasRef.current[newHoverIndexTextArea].page
            );
          }
        }

        // Also redraw the page you just left (if any)
        if (hoveredTextAreaIndexRef.current !== null) {
          const oldPageCanvas = document.getElementById(
            `overlay-page-${
              textAreasRef.current[hoveredTextAreaIndexRef.current].page
            }`
          ) as HTMLCanvasElement;
          if (oldPageCanvas) {
            drawWhiteout(
              oldPageCanvas,
              textAreasRef.current[hoveredTextAreaIndexRef.current].page
            );
          }
        }
      }

      // Also set the correct cursor: 'move' if hovering over a whiteout, 'default' otherwise.
      // This involves updating the class list of the canvas DOM element.
      if (newHoverIndex !== null || newHoverIndexTextArea !== null) {
        canvas.classList.add("cursor-move");
      } else {
        canvas.classList.remove("cursor-move");
      }

      if (!context) return;

      if (interactionModeTextAreaRef.current === "moving") {
        // Logic for moving an EXISTING whiteout
        const dx = currentX - startPoint.x;
        const dy = currentY - startPoint.y;
        const original = originalTextAreaRef.current;
        const ghostRect = {
          x: original.x + dx,
          y: original.y + dy,
          width: original.width,
          height: original.height,
        };

        // Draw the ghost outline
        context.strokeStyle = "rgba(0, 0, 0, 0.8)";
        context.lineWidth = 2;
        context.setLineDash([5, 5]); // Dashed line for moving
        context.strokeRect(
          ghostRect.x,
          ghostRect.y,
          ghostRect.width,
          ghostRect.height
        );
        context.setLineDash([]); // Reset line style
      }

      if (interactionModeRef.current === "moving") {
        // Logic for moving an EXISTING whiteout
        const dx = currentX - startPoint.x;
        const dy = currentY - startPoint.y;
        const original = originalWhiteoutRef.current;
        const ghostRect = {
          x: original.x + dx,
          y: original.y + dy,
          width: original.width,
          height: original.height,
        };

        // Draw the ghost outline
        context.strokeStyle = "rgba(0, 0, 0, 0.8)";
        context.lineWidth = 2;
        context.setLineDash([5, 5]); // Dashed line for moving
        context.strokeRect(
          ghostRect.x,
          ghostRect.y,
          ghostRect.width,
          ghostRect.height
        );
        context.setLineDash([]); // Reset line style
      } else if (interactionModeRef.current === "resizing") {
        // Logic for resizing an EXISTING whiteout
        const original = originalWhiteoutRef.current;
        const handle = resizeHandleRef.current;
        const dx = currentX - startPoint.x;
        const dy = currentY - startPoint.y;

        // Calculate new dimensions (simplified, requires full resize logic which is lengthy)
        let newX = original.x,
          newY = original.y,
          newW = original.width,
          newH = original.height;

        // ... (Full resize logic is omitted for brevity, but would go here)
        // Example: South-East handle
        if (handle.includes("e")) newW = Math.max(5, original.width + dx);
        if (handle.includes("s")) newH = Math.max(5, original.height + dy);
        // Example: North-West handle
        if (handle.includes("w")) {
          newW = Math.max(5, original.width - dx);
          if (newW > 5) newX = original.x + dx;
        }
        if (handle.includes("n")) {
          newH = Math.max(5, original.height - dy);
          if (newH > 5) newY = original.y + dy;
        }

        const ghostRect = { x: newX, y: newY, width: newW, height: newH };

        // Draw the ghost outline (similar to moving)
        context.strokeStyle = "rgba(0, 0, 0, 0.8)";
        context.lineWidth = 2;
        context.strokeRect(
          ghostRect.x,
          ghostRect.y,
          ghostRect.width,
          ghostRect.height
        );
      }
    }
  };

  const handleMouseUp = (
    e: React.MouseEvent<HTMLCanvasElement>,
    pageNumber: number
  ) => {
    const canvas = e.currentTarget;
    const rect = canvas.getBoundingClientRect();
    const endX = e.clientX - rect.left;
    const endY = e.clientY - rect.top;
    const context = canvas.getContext("2d");
    const startPoint = startPointRef.current;

    //     if (modeRef.current == "text") {
    //   if (!textBoxLocationRef.current) return;
    // } else

    if (modeRef.current == "erase") {
      setIsHandleMouseDown(false);

      if (!startPoint) return;

      const xScreen = Math.min(startPoint.x, endX);
      const yScreen = Math.min(startPoint.y, endY);
      const widthScreen = Math.abs(endX - startPoint.x);
      const heightScreen = Math.abs(endY - startPoint.y);

      // Convert screen → pdf space
      const x = xScreen / zoomScaleRef.current;
      const y = yScreen / zoomScaleRef.current;
      const width = widthScreen / zoomScaleRef.current;
      const height = heightScreen / zoomScaleRef.current;

      if (width > 5 && height > 5) {
        setWhiteoutAreas((prev) => [
          ...prev,
          { x, y, width, height, page: startPoint.page },
        ]);
      }
    } else {
      if (
        selectedTextAreaIndexRef.current !== null &&
        interactionModeTextAreaRef.current === "deleting" &&
        isPointInTrashIconTextArea(endX, endY, originalTextAreaRef.current)
      ) {
        console.log("deleting in up (text area).");
        // This is the click to DELETE (handled if no drag/resize occurred)
        setTextAreas((prev) =>
          prev.filter((_, i) => i !== selectedTextAreaIndexRef.current)
        );
        setSelectedTextAreaIndex(null);
        toast.success("Text area deleted.");
      } // --- State-based Finalization Logic ---
      else if (interactionModeTextAreaRef.current === "moving") {
        const dx_screen = endX - startPoint.x;
        const dy_screen = endY - startPoint.y;

        const dx_pdf = dx_screen / zoomScaleRef.current;
        const dy_pdf = dy_screen / zoomScaleRef.current;

        const original = originalTextAreaRef.current;
        const index = selectedTextAreaIndexRef.current;

        setTextAreas((prev) =>
          prev.map((area, i) =>
            i === index
              ? {
                  ...area,
                  x: original.x + dx_pdf,
                  y: original.y + dy_pdf,
                }
              : area
          )
        );

        toast.success("Text area moved.");
      }

      if (
        selectedWhiteoutIndexRef.current !== null &&
        interactionModeRef.current === "deleting" &&
        isPointInTrashIcon(endX, endY, originalWhiteoutRef.current)
      ) {
        console.log("deleting in up.");
        // This is the click to DELETE (handled if no drag/resize occurred)
        setWhiteoutAreas((prev) =>
          prev.filter((_, i) => i !== selectedWhiteoutIndexRef.current)
        );
        setSelectedWhiteoutIndex(null);
        toast.success("Whiteout deleted.");
      } // --- State-based Finalization Logic ---
      else if (interactionModeRef.current === "moving") {
        const dx_screen = endX - startPoint.x;
        const dy_screen = endY - startPoint.y;

        const dx_pdf = dx_screen / zoomScaleRef.current;
        const dy_pdf = dy_screen / zoomScaleRef.current;

        const original = originalWhiteoutRef.current;
        const index = selectedWhiteoutIndexRef.current;

        setWhiteoutAreas((prev) =>
          prev.map((area, i) =>
            i === index
              ? {
                  ...area,
                  x: original.x + dx_pdf,
                  y: original.y + dy_pdf,
                }
              : area
          )
        );

        toast.success("Whiteout moved.");
      } else if (interactionModeRef.current === "resizing") {
        const dx_screen = endX - startPoint.x;
        const dy_screen = endY - startPoint.y;

        const dx_pdf = dx_screen / zoomScaleRef.current;
        const dy_pdf = dy_screen / zoomScaleRef.current;

        const original = originalWhiteoutRef.current;
        const index = selectedWhiteoutIndexRef.current;
        const handle = resizeHandleRef.current;

        let newX = original.x;
        let newY = original.y;
        let newW = original.width;
        let newH = original.height;

        // East (width)
        if (handle.includes("e")) newW = Math.max(5, original.width + dx_pdf);

        // South (height)
        if (handle.includes("s")) newH = Math.max(5, original.height + dy_pdf);

        // Full resize logic for NW, NE, SW, SE (omitted for brevity)
        // ... (Recalculate newX, newY, newW, newH based on handle and dx/dy)

        // West
        if (handle.includes("w")) {
          newW = Math.max(5, original.width - dx_pdf);
          if (newW > 5) newX = original.x + dx_pdf;
        }

        // North
        if (handle.includes("n")) {
          newH = Math.max(5, original.height - dy_pdf);
          if (newH > 5) newY = original.y + dy_pdf;
        }

        if (newW > 5 && newH > 5) {
          setWhiteoutAreas((prev) =>
            prev.map((area, i) =>
              i === index
                ? { ...area, x: newX, y: newY, width: newW, height: newH }
                : area
            )
          );

          toast.success("Whiteout resized.");
        } else {
          toast.error("Whiteout too small, resizing reverted.");
        }
      }
    }

    // Reset interaction state
    setStartPoint(null);
    setOriginalWhiteout(null);
    setInteractionMode("none"); // Reset mode after action
    setOriginalTextArea(null);
    setInteractionModeTextArea("none"); // Reset mode after action
    setResizeHandle("none");

    if (context) {
      context.clearRect(0, 0, canvas.width, canvas.height);
      drawWhiteout(canvas, pageNumber);
      drawTextAreas(canvas, pageNumber); // <--- ADD THIS LINE
    }
  };

  // Download edited PDF
  const handleDownload = async () => {
    if (!pdfData) return;

    console.log(whiteoutAreas.length);

    try {
      const pdfDoc = await PDFDocument.load(pdfData);
      const pages = pdfDoc.getPages();

      // For each whiteout rectangle:
      whiteoutAreas.forEach((area) => {
        // Get the PDF page
        const page = pages[area.page - 1];
        if (!page) return;

        // Get the corresponding canvas DOM element
        const canvas = document.getElementById(
          `pdf-page-${area.page}`
        ) as HTMLCanvasElement;

        if (!canvas) return;

        // PDF size
        const { width: pdfWidth, height: pdfHeight } = page.getSize();

        // PDF coordinates (whiteoutAreas are in PDF coordinate space)
        const pdfX = area.x;
        const pdfY = pdfHeight - (area.y + area.height); // flip Y axis

        page.drawRectangle({
          x: pdfX,
          y: pdfY,
          width: area.width,
          height: area.height,
          color: rgb(1, 1, 1),
        });
      });

      // PDF-lib supports standard fonts without loading them.
      const helveticaFont = await pdfDoc.embedFont(FONT_NAME);

      textAreas.forEach((area) => {
        // Get the PDF page (pages are 0-indexed in array, 1-indexed in UI)
        const page = pages[area.page - 1];
        if (!page) return;

        // PDF size
        const { height: pdfHeight } = page.getSize();

        // 1. Calculate the PDF coordinates
        const pdfX = area.x; // X is the same (left-to-right)

        // 2. Adjust Y for PDF coordinate system (bottom-up, and text baseline is at the bottom of the text)
        // area.y is the top edge of the text box (or where the text starts).
        // We subtract the total Y (area.y) plus the FONT_SIZE to get the baseline's distance from the bottom.
        // NOTE: This assumes area.y is the top of the text block.
        const pdfY = pdfHeight - area.y - FONT_SIZE;

        page.drawText(area.text, {
          x: pdfX,
          y: pdfY,
          size: FONT_SIZE, // Use the base unscaled font size
          font: helveticaFont,
          color: rgb(0, 0, 0), // Black color
        });
      });

      // Save new PDF
      const editedPdfBytes = await pdfDoc.save();
      const blob = new Blob([new Uint8Array(editedPdfBytes)], {
        type: "application/pdf",
      });

      saveAs(blob, fileName.replace(".pdf", "_edited.pdf"));
      toast.success("PDF downloaded successfully!");
    } catch (error) {
      console.error("Error downloading PDF:", error);
      toast.error("Failed to download PDF");
    }
  };

  // Function to toggle between select and erase modes
  // const toggleMode = () => {
  //   setMode((prevMode) => (prevMode === "select" ? "erase" : "select"));
  // };

  // --- End Drawing Logic ---

  if (loading && !pdfData) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
        <p className="ml-2 text-lg text-gray-600">Loading...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-10 bg-white shadow-md border-b border-gray-100 p-4">
        <div className="flex items-center justify-between max-w-7xl mx-auto">
          <button
            onClick={() => navigate("/")}
            className="flex items-center text-gray-600 hover:text-primary transition-colors"
          >
            <ArrowLeft className="w-5 h-5 mr-2" />
            <span className="font-medium">Back to Upload</span>
          </button>
          <h1 className="text-xl font-bold text-gray-800 truncate max-w-sm sm:max-w-lg">
            {fileName}
          </h1>
          {/* <p className="text-sm text-muted-foreground">
            Page {currentPage} of {numPages}
          </p> */}
          {/* Placeholder for future editor tools */}
          <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setCurrentPage((p) => {
                  const newPage = Math.max(1, p - 1);
                  goToPage(newPage);
                  return newPage;
                });
              }}
              disabled={currentPage <= 1}
              className="h-8 w-8"
            >
              <ChevronLeft className="w-4 h-4" />
            </Button>

            <span className="px-3 text-sm font-medium text-foreground">
              {currentPage} / {numPages}
            </span>

            <Button
              variant="ghost"
              size="icon"
              onClick={() => {
                setCurrentPage((p) => {
                  const newPage = Math.min(numPages, p + 1);
                  goToPage(newPage);
                  return newPage;
                });
              }}
              disabled={currentPage >= numPages}
              className="h-8 w-8"
            >
              <ChevronRight className="w-4 h-4" />
            </Button>
          </div>

          {/* Zoom Controls (NEW BLOCK) */}
          <div className="flex items-center gap-1 bg-muted rounded-lg p-1">
            <Button
              variant="ghost"
              size="icon"
              onClick={zoomOut}
              disabled={zoomScale <= 0.5} // Disable at minimum zoom
              className="h-8 w-8"
            >
              <Minus className="w-4 h-4" />
            </Button>

            <span className="px-3 text-sm font-medium text-foreground min-w-[50px] text-center">
              {zoomPercentage}%
            </span>

            <Button
              variant="ghost"
              size="icon"
              onClick={zoomIn}
              disabled={zoomScale >= 3.0} // Disable at maximum zoom
              className="h-8 w-8"
            >
              <Plus className="w-4 h-4" />
            </Button>
          </div>
          {/* End Zoom Controls */}

          <div className="w-32"></div>
          <button
            // Update the button to toggle the drawing mode
            // onClick={() => setIsErasing(!isErasing)}
            // onClick={toggleMode}
            onClick={() => setEditorMode("select")}
            // Use a class to visually indicate the active state
            className={`flex items-center transition-colors ${
              // isErasing
              //   ? "text-primary font-semibold"
              //   : "text-gray-600 hover:text-primary"
              mode === "select"
                ? "text-primary font-semibold"
                : "text-gray-600 hover:text-primary"
            }`}
          >
            <MousePointer className="w-5 h-5 mr-2" />
            {/* Optional: Add text to show state */}
            <span className="hidden sm:inline"></span>
          </button>
          <button
            // Update the button to toggle the drawing mode
            // onClick={() => setIsErasing(!isErasing)}
            // onClick={toggleMode}
            onClick={() => setEditorMode("erase")} // Use a class to visually indicate the active state
            className={`flex items-center transition-colors ${
              // isErasing
              //   ? "text-primary font-semibold"
              //   : "text-gray-600 hover:text-primary"
              mode === "erase"
                ? "text-primary font-semibold"
                : "text-gray-600 hover:text-primary"
            }`}
          >
            <Eraser className="w-5 h-5 mr-2" />
            {/* Optional: Add text to show state */}
            <span className="hidden sm:inline"></span>
          </button>
          <button
            // Update the button to toggle the drawing mode
            // onClick={() => setIsErasing(!isErasing)}
            // onClick={toggleMode}
            onClick={() => setEditorMode("text")} // Use a class to visually indicate the active state
            className={`flex items-center transition-colors ${
              // isErasing
              //   ? "text-primary font-semibold"
              //   : "text-gray-600 hover:text-primary"
              mode === "text"
                ? "text-primary font-semibold"
                : "text-gray-600 hover:text-primary"
            }`}
          >
            <Type className="w-5 h-5 mr-2" />
            {/* Optional: Add text to show state */}
            <span className="hidden sm:inline"></span>
          </button>
          <button
            // Make sure the download button is updated to use the full `Button` component if you want the correct styling
            onClick={handleDownload}
            className="flex items-center text-white bg-primary hover:bg-primary/90 px-3 py-1.5 rounded-md transition-colors"
            disabled={whiteoutAreas.length === 0} // Disable if no edits have been made
          >
            <Download className="w-4 h-4 mr-2" />
          </button>
        </div>
      </header>

      {/* Main Content Area */}
      <main className="flex-grow overflow-y-auto" ref={mainRef}>
        {/* <div className="max-w-7xl mx-auto"> */}
        <div className="mx-auto">
          {loading && (
            <div className="flex flex-col items-center justify-center h-64 bg-white rounded-lg shadow-inner">
              <Loader2 className="h-8 w-8 animate-spin text-primary mb-3" />
              <p className="text-gray-600">Rendering PDF pages...</p>
            </div>
          )}

          {/* PDF Viewer Container */}
          <div
            ref={pdfViewerRef}
            id="pdfViewerDiv"
            // Apply a class based on the current mode for cursor styling
            className={`bg-gray-400 min-h-[500px] shadow-inner ${
              mode === "erase" ? "erasing-mode" : "select-mode"
            }`}
          >
            {/* Canvases will be inserted here */}
            {currTextArea !== null &&
              // editingTextAreaIndex !== null &&
              // textAreas[editingTextAreaIndex] &&
              modeRef.current === "text" && (
                <div
                  className="absolute z-[100] transform origin-top-left"
                  style={{
                    // We use absolute positioning inside the main pdfViewerRef div.
                    // The actual top/left is set in the useEffect for dynamic positioning.
                    // The width/height can be dynamic or fixed based on your design.
                    width: currTextArea.width * zoomScale,
                  }}
                >
                  <textarea
                    ref={inputRef}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    // onBlur={() => onSave(inputText)} // Auto-save when focus is lost
                    onKeyDown={handleKeyDown}
                    className="w-full bg-yellow-50/90 border border-yellow-500 p-1 resize-none"
                    style={{
                      fontSize: `${FONT_SIZE * zoomScale}px`,
                      // Set height to be auto-sizing or fixed based on single-line/multi-line
                      minHeight: `${(FONT_SIZE + 4) * zoomScale}px`,
                      lineHeight: 1.2,
                    }}
                    rows={1} // Start as one row
                  />
                </div>
              )}
            {!loading &&
              pdfData &&
              pdfViewerRef.current?.children.length === 0 && (
                <p className="text-center text-gray-500 pt-20">
                  Failed to render document. Check console for errors.
                </p>
              )}
          </div>
        </div>
      </main>

      {/* Tailwind configuration for aesthetics */}
      <style>{`
    /* Custom styles if needed, Tailwind is primary */
    .page-container {
        /* This is crucial: it wraps the two canvases and gives them a relative context */
        position: relative; 
    }
    .pdf-page, .overlay-canvas {
        /* Both canvases must be positioned absolutely to stack perfectly */
        position: absolute; 
        top: 0;
        left: 0;
    }
    .pdf-page {
        z-index: 1; /* PDF layer */
        box-shadow: 0 4px 6px -1px rgba(0, 0, 0, 0.1), 0 2px 4px -2px rgba(0, 0, 0, 0.1);
        // border-radius: 0.5rem;

    }
    .overlay-canvas {
        z-index: 2; /* Drawing layer, higher than PDF */
    }

    /* NEW RULE: Apply crosshair cursor to canvas children when in erasing-mode */
    .erasing-mode .overlay-canvas {
        cursor: crosshair;
    }
        /* CURSOR RULE: Apply default pointer when in select mode */
    .select-mode .overlay-canvas {
        cursor: default !important;
    }
        .overlay-canvas.cursor-nwse {
        cursor: nwse-resize !important;
    }
    .overlay-canvas.cursor-nesw {
        cursor: nesw-resize !important;
    }
    .overlay-canvas.cursor-ns {
        cursor: ns-resize !important;
    }
    .overlay-canvas.cursor-ew {
        cursor: ew-resize !important;
    }
    .overlay-canvas.cursor-move {
        cursor: move !important;
    }
`}</style>
    </div>
  );
};

export default Editor;
