import assert from 'node:assert/strict'
import {test} from 'node:test'
import {clampFeedbackPosition} from './diagnostic-feedback-position.ts'
test('a moved feedback panel stays reachable after dragging, expanding and resizing',()=>{
  const viewport={width:900,height:880}
  assert.deepEqual(clampFeedbackPosition({x:-500,y:-200},{width:420,height:300},viewport),{x:8,y:8})
  assert.deepEqual(clampFeedbackPosition({x:850,y:850},{width:420,height:300},viewport),{x:472,y:572})
  assert.deepEqual(clampFeedbackPosition({x:472,y:572},{width:356,height:540},{width:380,height:700}),{x:16,y:152})
})
