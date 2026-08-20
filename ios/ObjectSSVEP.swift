//
//  ObjectSSVEP.swift
//  CXRClientDemo
//
//  Object-anchored SSVEP: photograph what the glasses see, find things worth selecting,
//  and flicker a target on each one.
//
//  Pipeline, all of it on hardware we have already proved works:
//
//      glasses camera --takePhotoWithData--> local TCP --> iPhone
//                                                          | Vision
//                                                          v
//                                            boxes in PHOTO pixels
//                                                          | mapToDisplay()
//                                                          v
//                                            boxes in DISPLAY pixels
//                                                          | openApp(url:)
//                                                          v
//                                            glasses render flicker there
//
//  Detection runs on the PHONE, deliberately. The AR1 in the glasses is already rendering the
//  stimulus, and we spent real effort establishing that its frame timing is clean (0.96 ms
//  jitter, 99.7% single-vsync); handing it a detector to run as well is the fastest way to
//  throw that away to thermal throttling.
//
//  Boxes travel as a deeplink query parameter rather than a CXR custom command. That is not
//  laziness: it means this needs nothing from the glasses-side CXR-S SDK, whose compatibility
//  with CXR-L (iOS) we never managed to confirm.
//
//  SNAPSHOT-AND-FREEZE, not continuous AR. One photo, boxes locked in display coordinates,
//  user holds still and looks at the one they want. Tracking the boxes live would put the
//  stimulus in motion during the decoding window, which changes its retinal position and
//  degrades the very response we are trying to read.
//

import Foundation
import UIKit
import Vision
import RGCxrClient

final class ObjectSSVEP {

    // MARK: - Geometry (CALIBRATE THESE)
    //
    // Camera and waveguide are physically offset, the camera sees far wider than the display,
    // and the correct overlay position technically depends on object distance (parallax) and
    // on where the user's eye sits. There is no eye tracking and no depth sensor, so a fixed
    // linear map is the honest ceiling here.
    //
    // It is good enough ONLY because SSVEP is forgiving: the flicker has to be foveated, not
    // registered. A degree or two of error still lands the patch on the object unambiguously.
    // Tune by eye — see calibrationHint() for the procedure.

    /// Horizontal FOV of the glasses camera, degrees. Rokid publishes nothing usable; 70 deg
    /// is a typical value for this class of wide camera and is the first thing to tune.
    static var cameraFOVDeg: Double = 70.0

    /// Horizontal FOV covered by the 480 px wide display surface, degrees. Rokid Glasses are
    /// quoted at 30 deg diagonal; for a 4:3 frame that is 24 deg horizontal.
    static var displayFOVDeg: Double = 24.0

    /// Residual translation in display pixels, for the camera/eye offset. Positive x moves the
    /// overlay right, positive y moves it down.
    static var offsetX: Double = 0
    static var offsetY: Double = 0

    // The glasses render surface, and Rokid's usable content band inside it.
    static let dispW = 480, dispH = 640
    static let contentTop = 80, contentBottom = 560

    // MARK: - Detection

    struct Detection {
        let rect: CGRect        // in photo pixels, origin top-left
        let label: String
        let score: Float
    }

    /// Find things worth selecting, using only what ships with iOS — no model file, no
    /// download, no conversion. Faces and people are exact; objectness saliency is the
    /// general-purpose fallback that answers "what in this frame looks like a thing".
    static func detect(in image: UIImage, completion: @escaping ([Detection]) -> Void) {
        guard let cg = image.cgImage else { completion([]); return }
        let w = CGFloat(cg.width), h = CGFloat(cg.height)

        // Vision returns normalised coordinates with the ORIGIN AT BOTTOM-LEFT. Everything
        // downstream (and the glasses display) is top-left, so flip y exactly once, here.
        func toPixels(_ bb: CGRect) -> CGRect {
            CGRect(x: bb.minX * w, y: (1 - bb.maxY) * h, width: bb.width * w, height: bb.height * h)
        }

        let faces = VNDetectFaceRectanglesRequest()
        let people = VNDetectHumanRectanglesRequest()
        let salient = VNGenerateObjectnessBasedSaliencyImageRequest()

        DispatchQueue.global(qos: .userInitiated).async {
            var out: [Detection] = []
            let handler = VNImageRequestHandler(cgImage: cg, orientation: .up, options: [:])
            try? handler.perform([faces, people, salient])

            for o in (faces.results ?? []) {
                out.append(Detection(rect: toPixels(o.boundingBox), label: "face", score: o.confidence))
            }
            for o in (people.results ?? []) {
                out.append(Detection(rect: toPixels(o.boundingBox), label: "person", score: o.confidence))
            }
            // Saliency yields a handful of "this looks like an object" regions with no class.
            // Enough for a selection UI, where what matters is WHICH one you picked, not what
            // the system thinks it is.
            for obs in (salient.results ?? []) {
                for o in (obs.salientObjects ?? []) {
                    // Objectness saliency happily returns one region covering most of the frame
                    // when the scene has a single dominant subject or is just ambiguous. That is
                    // "everything is interesting", not a selectable object, and it was one half
                    // of the giant-flickering-square bug.
                    let frac = o.boundingBox.width * o.boundingBox.height
                    if frac > 0.45 { continue }
                    out.append(Detection(rect: toPixels(o.boundingBox), label: "obj", score: o.confidence))
                }
            }
            DispatchQueue.main.async { completion(out) }
        }
    }

    // MARK: - Camera pixels -> display pixels

    /// Smallest / largest SSVEP target, in degrees of visual angle.
    ///
    /// A target is NOT the object's outline. Below ~2.5 deg the response gets weak; above ~5
    /// deg you gain nothing and start colliding with neighbours. So the target is a fixed-size
    /// marker placed AT the object, and the object's own size only nudges it within this range.
    ///
    /// Sizing the ring to the object was the first attempt and it was wrong: the display packs
    /// 480 px into 24 deg (20 px/deg) while a 1280 px photo spans ~70 deg (18.3 px/deg), so the
    /// mapping actually MAGNIFIES by ~1.09x. Anything subtending more than the display's own
    /// FOV then produced a box larger than the screen — a hollow square with its edges off in
    /// space, flickering. You cannot draw a ring around something bigger than your screen.
    static var minTargetDeg: Double = 2.8
    static var maxTargetDeg: Double = 4.5

    /// Map a photo-space rect to a fixed-size display target at the object's centre, or nil if
    /// the object falls outside the displayable window. The camera sees about three times as
    /// wide as the display, so most detections legitimately have nowhere to be drawn — dropping
    /// them is correct, not a bug.
    static func mapToDisplay(_ r: CGRect, photoSize: CGSize) -> CGRect? {
        let camPxPerDeg = Double(photoSize.width) / cameraFOVDeg
        let dispPxPerDeg = Double(dispW) / displayFOVDeg
        let k = dispPxPerDeg / camPxPerDeg

        let cxCam = Double(photoSize.width) / 2, cyCam = Double(photoSize.height) / 2
        let cxDisp = Double(dispW) / 2, cyDisp = Double(contentTop + contentBottom) / 2

        let x = cxDisp + (Double(r.midX) - cxCam) * k + offsetX
        let y = cyDisp + (Double(r.midY) - cyCam) * k + offsetY

        // Position from the object, SIZE from the clamp — never from the object.
        let objDeg = Double(min(r.width, r.height)) / camPxPerDeg
        let side = min(max(objDeg, minTargetDeg), maxTargetDeg) * dispPxPerDeg

        let out = CGRect(x: x - side / 2, y: y - side / 2, width: side, height: side)
        // Require the whole target, not just its centre, to sit inside the content band: a
        // marker clipped by the edge no longer reads as pointing at anything.
        guard out.minX >= 0, out.maxX <= CGFloat(dispW),
              out.minY >= CGFloat(contentTop), out.maxY <= CGFloat(contentBottom) else { return nil }
        return out
    }

    // MARK: - Choosing which detections become targets

    /// Pick at most `maxN` boxes that are big enough to drive a VEP and far enough apart not to
    /// contaminate each other.
    ///
    /// Both constraints are the same one we hit with the fixed grid: inside 24x18 degrees there
    /// is only so much room. A target below ~2.5 deg gives a weak response, and neighbours that
    /// nearly touch leak flicker into each other's foveal region, which is exactly the crosstalk
    /// that makes dense SSVEP layouts fail.
    static func selectTargets(_ boxes: [CGRect], maxN: Int) -> [CGRect] {
        let dispPxPerDeg = Double(dispW) / displayFOVDeg
        // Centre-to-centre. Targets are at most maxTargetDeg wide, so this leaves a real gap
        // rather than letting neighbours touch — adjacent flicker leaking into the foveal
        // region is the classic reason dense SSVEP layouts fall apart.
        let minGap = (maxTargetDeg + 1.5) * dispPxPerDeg

        var chosen: [CGRect] = []
        // Biggest first: nearer / more prominent objects are both easier to hit with the eye
        // and more likely to be what the user meant. Sizes are already clamped by
        // mapToDisplay, so this only enforces spacing and count.
        for b in boxes.sorted(by: { $0.width * $0.height > $1.width * $1.height }) {
            if chosen.count >= maxN { break }
            let clash = chosen.contains { c in
                hypot(Double(c.midX - b.midX), Double(c.midY - b.midY)) < minGap
            }
            if !clash { chosen.append(b) }
        }
        return chosen
    }

    // MARK: - Deeplink

    static func deeplink(boxes: [CGRect], freqs: [Double], wave: String = "sine",
                         bright: Int = 180, floor: Int = 45, style: String = "ring",
                         ring: Int = 12) -> String {
        let boxSpec = boxes.map {
            "\(Int($0.minX)),\(Int($0.minY)),\(Int($0.width)),\(Int($0.height))"
        }.joined(separator: ";")
        let freqSpec = freqs.prefix(boxes.count).map { String(format: "%.3f", $0) }.joined(separator: ",")
        return "ssvepprobe://run?wave=\(wave)&bright=\(bright)&floor=\(floor)"
             + "&style=\(style)&ring=\(ring)&flashms=0"
             + "&freqs=\(freqSpec)&boxes=\(boxSpec)"
    }

    /// 60 Hz measured on the glasses at 59.84 Hz. These are refresh-locked (whole frames per
    /// cycle) and harmonically clean — no target's 2nd or 3rd harmonic lands on another.
    /// Beyond four targets the square wave has to give way to the sampled sinusoid, which the
    /// greyscale test showed this panel can render.
    static let freqs8: [Double] = [8.549, 9.5, 10.0, 11.0, 12.0, 13.0, 15.0, 16.5]

    static func calibrationHint() -> String {
        """
        标定方法：把一个明显的物体放在正前方，看方块偏到哪边。
          方块整体偏移 → 调 offsetX / offsetY（单位：显示像素）
          方块比物体大/小 → 调 cameraFOVDeg（调大=叠加缩小）
        当前: camFOV=\(Int(cameraFOVDeg))° dispFOV=\(Int(displayFOVDeg))° off=(\(Int(offsetX)),\(Int(offsetY)))
        """
    }
}
