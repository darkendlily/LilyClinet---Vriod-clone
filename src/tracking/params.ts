/** Catalogue of tracking inputs. Names follow the VTube Studio API's default parameter names where they exist. */
export interface InputDef {
  id: string;
  min: number;
  max: number;
  neutral: number;
  group: 'Face' | 'Eyes' | 'Mouth' | 'Brows' | 'Voice' | 'Other' | 'ARKit' | 'Custom';
  description: string;
}

export const INPUTS: InputDef[] = [
  { id: 'FaceFound', min: 0, max: 1, neutral: 0, group: 'Face', description: '1 while a face is detected' },
  { id: 'FaceAngleX', min: -30, max: 30, neutral: 0, group: 'Face', description: 'Head turn left/right (deg, + = your right)' },
  { id: 'FaceAngleY', min: -30, max: 30, neutral: 0, group: 'Face', description: 'Head up/down (deg, + = up)' },
  { id: 'FaceAngleZ', min: -30, max: 30, neutral: 0, group: 'Face', description: 'Head tilt (deg, + = toward your right shoulder)' },
  { id: 'FacePositionX', min: -10, max: 10, neutral: 0, group: 'Face', description: 'Head position left/right (cm)' },
  { id: 'FacePositionY', min: -10, max: 10, neutral: 0, group: 'Face', description: 'Head position up/down (cm)' },
  { id: 'FacePositionZ', min: -10, max: 10, neutral: 0, group: 'Face', description: 'Distance to camera change (cm, + = closer)' },
  { id: 'EyeOpenLeft', min: 0, max: 1, neutral: 1, group: 'Eyes', description: 'Left eye openness' },
  { id: 'EyeOpenRight', min: 0, max: 1, neutral: 1, group: 'Eyes', description: 'Right eye openness' },
  { id: 'EyeLeftX', min: -1, max: 1, neutral: 0, group: 'Eyes', description: 'Left eye gaze horizontal' },
  { id: 'EyeLeftY', min: -1, max: 1, neutral: 0, group: 'Eyes', description: 'Left eye gaze vertical' },
  { id: 'EyeRightX', min: -1, max: 1, neutral: 0, group: 'Eyes', description: 'Right eye gaze horizontal' },
  { id: 'EyeRightY', min: -1, max: 1, neutral: 0, group: 'Eyes', description: 'Right eye gaze vertical' },
  { id: 'Brows', min: 0, max: 1, neutral: 0.5, group: 'Brows', description: 'Both brows (0.5 = neutral)' },
  { id: 'BrowLeftY', min: 0, max: 1, neutral: 0.5, group: 'Brows', description: 'Left brow height' },
  { id: 'BrowRightY', min: 0, max: 1, neutral: 0.5, group: 'Brows', description: 'Right brow height' },
  { id: 'MouthOpen', min: 0, max: 1, neutral: 0, group: 'Mouth', description: 'Mouth opening from the camera' },
  { id: 'MouthSmile', min: 0, max: 1, neutral: 0.5, group: 'Mouth', description: 'Smile (1) ↔ frown (0)' },
  { id: 'MouthX', min: -1, max: 1, neutral: 0, group: 'Mouth', description: 'Mouth shifted sideways' },
  { id: 'CheekPuff', min: 0, max: 1, neutral: 0, group: 'Mouth', description: 'Cheeks puffed' },
  { id: 'TongueOut', min: 0, max: 1, neutral: 0, group: 'Mouth', description: 'Tongue out (phone trackers only)' },
  { id: 'VoiceVolume', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Microphone level after noise gate' },
  { id: 'VoiceActive', min: 0, max: 1, neutral: 0, group: 'Voice', description: '1 while you are speaking' },
  { id: 'VoiceVolumePlusMouthOpen', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Mouth from mic and camera combined' },
  { id: 'VoiceA', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Vowel estimate: A' },
  { id: 'VoiceI', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Vowel estimate: I' },
  { id: 'VoiceU', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Vowel estimate: U' },
  { id: 'VoiceE', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Vowel estimate: E' },
  { id: 'VoiceO', min: 0, max: 1, neutral: 0, group: 'Voice', description: 'Vowel estimate: O' },
  { id: 'MousePositionX', min: -1, max: 1, neutral: 0, group: 'Other', description: 'Mouse cursor X on the main monitor' },
  { id: 'MousePositionY', min: -1, max: 1, neutral: 0, group: 'Other', description: 'Mouse cursor Y on the main monitor' },
  { id: 'AutoBlink', min: 0, max: 1, neutral: 1, group: 'Other', description: 'Automatic blink cycle (1 = open)' },
  { id: 'Time', min: 0, max: 1, neutral: 0, group: 'Other', description: 'Slow 0..1 sine for idle motion' },
];

export const ARKIT = [
  'browDownLeft', 'browDownRight', 'browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'cheekPuff', 'cheekSquintLeft',
  'cheekSquintRight', 'eyeBlinkLeft', 'eyeBlinkRight', 'eyeLookDownLeft', 'eyeLookDownRight', 'eyeLookInLeft',
  'eyeLookInRight', 'eyeLookOutLeft', 'eyeLookOutRight', 'eyeLookUpLeft', 'eyeLookUpRight', 'eyeSquintLeft',
  'eyeSquintRight', 'eyeWideLeft', 'eyeWideRight', 'jawForward', 'jawLeft', 'jawOpen', 'jawRight', 'mouthClose',
  'mouthDimpleLeft', 'mouthDimpleRight', 'mouthFrownLeft', 'mouthFrownRight', 'mouthFunnel', 'mouthLeft',
  'mouthLowerDownLeft', 'mouthLowerDownRight', 'mouthPressLeft', 'mouthPressRight', 'mouthPucker', 'mouthRight',
  'mouthRollLower', 'mouthRollUpper', 'mouthShrugLower', 'mouthShrugUpper', 'mouthSmileLeft', 'mouthSmileRight',
  'mouthStretchLeft', 'mouthStretchRight', 'mouthUpperUpLeft', 'mouthUpperUpRight', 'noseSneerLeft', 'noseSneerRight',
  'tongueOut',
];

for (const n of ARKIT) INPUTS.push({ id: n, min: 0, max: 1, neutral: 0, group: 'ARKit', description: `Raw ARKit blendshape ${n}` });

export const inputDef = (id: string) => INPUTS.find((i) => i.id === id);
