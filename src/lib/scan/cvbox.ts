// OpenCV's module object (and its namespace in the build) is "thenable".
// Importing it statically here and exporting it inside a plain object stops
// promises from trying to unwrap it when this file is loaded on demand.
import cv from '@techstark/opencv-js'
export const box: { cv: any } = { cv }
