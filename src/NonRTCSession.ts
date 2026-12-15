/*
 * NonRTCSession: an INVITE session without WebRTC media (C5 extension).
 *
 * Used for CSTA call control: the INVITE and re-INVITE/UPDATE requests carry
 * an application body (`invite_body`, with the Content-Type and
 * Content-Disposition given in the extraHeaders of the call) instead of SDP,
 * and a DummyRTCConnection stands in for the RTCPeerConnection.
 */

import * as JsSIP_C from './Constants';
import * as Exceptions from './Exceptions';
import { Logger } from './Logger';
import { RequestSender } from './RequestSender';
import { RTCSession, Status } from './RTCSession';
import type {
	ExtraHeaders,
	InfoEvent,
	ReofferOptions,
	RTCPeerConnectionDeprecated,
	SDPEvent,
} from './RTCSession';
import { Info as RTCSession_Info } from './RTCSession/Info';
import type { InfoEvent as InfoResponseEvent } from './RTCSession/Info';
import type { IncomingResponse, OutgoingRequest } from './SIPMessage';
import type { UA } from './UA';
import * as Utils from './Utils';

const logger = new Logger('RTCSession');

/**
 * Stands in for the RTCPeerConnection of a NonRTCSession: it creates and
 * takes dummy session descriptions and only tracks the signaling state.
 */
class DummyRTCConnection {
	readonly dummySDP: string = 'v=0\r\n';
	readonly dummyOffer: RTCSessionDescriptionInit = {
		type: 'offer',
		sdp: this.dummySDP,
	};
	readonly dummyAnswer: RTCSessionDescriptionInit = {
		type: 'answer',
		sdp: this.dummySDP,
	};
	sigstate: RTCSignalingState = 'stable';

	constructor() {
		logger.debug('DummyRTCSession created');
	}

	get connectionState(): RTCPeerConnectionState {
		logger.debug('DummyRTCSession.connectionState: connected');

		return 'connected';
	}

	get iceConnectionState(): RTCIceConnectionState {
		logger.debug('DummyRTCSession.iceConnectionState: completed');

		return 'completed';
	}

	get iceGatheringState(): RTCIceGatheringState {
		logger.debug('DummyRTCSession.iceGatheringState: complete');

		return 'complete';
	}

	get signalingState(): RTCSignalingState {
		logger.debug(`DummyRTCSession.signalingState: ${this.sigstate}`);

		return this.sigstate;
	}

	get canTrickleIceCandidates(): boolean {
		logger.debug('DummyRTCSession.canTrickleIceCandidates: false');

		return false;
	}

	get localDescription(): RTCSessionDescriptionInit {
		logger.debug('DummyRTCSession.localDescription: dummy');

		return this.dummyOffer;
	}

	get currentLocalDescription(): RTCSessionDescriptionInit {
		logger.debug('DummyRTCSession.currentLocalDescription: dummy');

		return this.dummyOffer;
	}

	get pendingLocalDescription(): RTCSessionDescriptionInit {
		logger.debug('DummyRTCSession.pendingLocalDescription: dummy');

		return this.dummyOffer;
	}

	get currentRemoteDescription(): RTCSessionDescriptionInit {
		logger.debug('DummyRTCSession.currentRemoteDescription: dummy');

		return this.dummyAnswer;
	}

	addEventListener(): void {
		logger.debug('DummyRTCSession.addEventListener()');
	}

	removeEventListener(): void {
		logger.debug('DummyRTCSession.removeEventListener()');
	}

	addIceCandidate(): void {
		logger.debug('DummyRTCSession.addIceCandidate()');
	}

	addTrack(): void {
		logger.debug('DummyRTCSession.addTrack()');
	}

	addTransceiver(): void {
		logger.debug('DummyRTCSession.addTransceiver()');
	}

	createOffer(): Promise<RTCSessionDescriptionInit> {
		logger.debug('DummyRTCSession.createOffer()');

		return Promise.resolve(this.dummyOffer);
	}

	createAnswer(): Promise<RTCSessionDescriptionInit> {
		logger.debug('DummyRTCSession.createAnswer()');

		return Promise.resolve(this.dummyAnswer);
	}

	setLocalDescription(
		desc: RTCSessionDescriptionInit
	): Promise<RTCSessionDescriptionInit> {
		logger.debug('DummyRTCSession.setLocalDescription()');
		if (desc.type === 'answer') {
			this.sigstate = 'stable';
		} else if (desc.type === 'offer') {
			this.sigstate = 'have-local-offer';
		}

		return Promise.resolve(desc);
	}

	setRemoteDescription(
		desc: RTCSessionDescriptionInit
	): Promise<RTCSessionDescriptionInit> {
		logger.debug('DummyRTCSession.setRemoteDescription()');
		if (desc.type === 'answer') {
			this.sigstate = 'stable';
		} else if (desc.type === 'offer') {
			this.sigstate = 'have-remote-offer';
		}

		return Promise.resolve(desc);
	}

	getSenders(): RTCRtpSender[] {
		logger.debug('DummyRTCSession.getSenders(): empty');

		return [];
	}

	getReceivers(): RTCRtpReceiver[] {
		logger.debug('DummyRTCSession.getReceivers(): empty');

		return [];
	}

	getTransceivers(): RTCRtpTransceiver[] {
		logger.debug('DummyRTCSession.getTransceivers(): empty');

		return [];
	}

	getStats(): Promise<unknown[]> {
		logger.debug('DummyRTCSession.getStats(): empty');

		return Promise.resolve([]);
	}

	close(): void {
		logger.debug('DummyRTCSession.close().');
	}
}

/**
 * Options of `NonRTCSession.sendInfo()`.
 */
export type NonRTCSendInfoOptions = ExtraHeaders & {
	eventHandlers?: {
		succeeded?: (event: InfoResponseEvent) => void;
		failed?: (event: InfoResponseEvent) => void;
	};
};

/**
 * The Content-Type and Content-Disposition header fields of the initial
 * INVITE, which the re-INVITE and UPDATE requests repeat.
 */
type KnownHeaders = {
	contentType: string;
	contentDisposition?: string;
};

export class NonRTCSession extends RTCSession {
	/**
	 * The body of the initial INVITE.
	 */
	invite_body = '';

	#initialExtraHeaders: string[] | null = null;

	constructor(ua: UA) {
		super(ua);
	}

	override toString(): string {
		return `NonRTCSession id=${String(this.id)}, body=${String(
			this.invite_body
		)}`;
	}

	override isWrongContentType(contentType: string | undefined): boolean {
		return !contentType?.startsWith('application/');
	}

	protected override _createRTCConnection(): void {
		logger.debug('NonRTCSession.createRTCConnection: DummyRTCConnection');
		this._connection =
			new DummyRTCConnection() as unknown as RTCPeerConnectionDeprecated;
	}

	/**
	 * Initial Request Sender
	 */
	protected override _sendInitialRequest(
		mediaConstraints: MediaStreamConstraints,
		rtcOfferConstraints: RTCOfferOptions | null,
		mediaStream: MediaStream | null
	): void {
		logger.debug('NonRTCSession._sendInitialRequest: creating RequestSender');
		const request_sender = new RequestSender(
			this.ua,
			this._request as OutgoingRequest,
			{
				onRequestTimeout: () => {
					this.onRequestTimeout();
				},
				onTransportError: () => {
					this.onTransportError();
				},
				// Update the request on authentication.
				onAuthenticated: request => {
					this._request = request;
				},
				onReceiveResponse: response => {
					this._receiveInviteResponse(response);
				},
			}
		);

		logger.debug('NonRTCSession._sendInitialRequest: RequestSender created');

		// This Promise is resolved within the next iteration, so the app has now
		// a chance to set events such as 'peerconnection' and 'connecting'.
		Promise.resolve()
			// Get a stream if required.
			.then(() => {
				// A stream is given, let the app set events such as 'peerconnection' and 'connecting'.
				if (mediaStream) {
					logger.debug('NonRTCSession._sendInitialRequest: have mediaStream');

					return mediaStream;
				} else {
					this._localMediaStreamLocallyGenerated = true;

					logger.debug('NonRTCSession._sendInitialRequest: create mediaStream');

					return new MediaStream();
				}
			})
			.then(stream => {
				if (this._status === Status.TERMINATED) {
					throw new Error('terminated');
				}

				const request = this._request as OutgoingRequest;

				logger.debug('NonRTCSession._sendInitialRequest: storing mediaStream');
				this._localMediaStream = stream;
				request.body = this.invite_body;

				// TODO: should this be triggered here?
				logger.debug('NonRTCSession._sendInitialRequest: _connecting');
				this._connecting(request);

				this._status = Status.INVITE_SENT;

				logger.debug('emit "sending" [request:%o]', request);

				// Emit 'sending' so the app can mangle the body before the request is sent.
				this.emit('sending', { request });

				this.#initialExtraHeaders = request.extraHeaders;

				request_sender.send();
			})
			.catch(error => {
				if (this._status === Status.TERMINATED) {
					return;
				}

				logger.warn(error);
			});
	}

	/**
	 * The Content-Type and Content-Disposition of the initial INVITE.
	 */
	#knownHeaders(): KnownHeaders {
		const knownHdrs: KnownHeaders = {
			contentType: 'Content-Type: application/sdp',
		};

		if (this.#initialExtraHeaders) {
			this.#initialExtraHeaders.forEach(hdr => {
				if (hdr?.startsWith('Content-Type:')) {
					knownHdrs.contentType = hdr;
				} else if (hdr?.startsWith('Content-Disposition:')) {
					knownHdrs.contentDisposition = hdr;
				}
			});
		}

		return knownHdrs;
	}

	/**
	 * Send Re-INVITE
	 */
	protected override _sendReinvite(options: ReofferOptions = {}): void {
		logger.debug('NonRTCSession.sendReinvite()');

		const extraHeaders = Utils.cloneArray(options.extraHeaders);
		const eventHandlers = Utils.cloneObject(options.eventHandlers);
		const rtcOfferConstraints =
			options.rtcOfferConstraints || this._rtcOfferConstraints || null;

		let succeeded = false;

		const knownHdrs = this.#knownHeaders();

		if (knownHdrs.contentDisposition) {
			extraHeaders.push(knownHdrs.contentDisposition);
		}
		extraHeaders.push(`Contact: ${this.contact}`);
		extraHeaders.push(knownHdrs.contentType);

		// Session Timers.
		if (this._sessionTimers.running) {
			extraHeaders.push(
				`Session-Expires: ${this._sessionTimers.currentExpires};refresher=${this._sessionTimers.refresher ? 'uac' : 'uas'}`
			);
		}

		this._connectionPromiseQueue = this._connectionPromiseQueue
			.then(() => this._createLocalDescription('offer', rtcOfferConstraints))
			.then(sdp => {
				sdp = this._mangleOffer(sdp);

				const e: SDPEvent = { originator: 'local', type: 'offer', sdp };

				logger.debug('emit "sdp"');
				this.emit('sdp', e);

				this.sendRequest(JsSIP_C.INVITE, {
					extraHeaders,
					body: sdp,
					eventHandlers: {
						onSuccessResponse: response => {
							onSucceeded.call(this, response);
							succeeded = true;
						},
						onErrorResponse: response => {
							onFailed.call(this, response);
						},
						onTransportError: () => {
							this.onTransportError(); // Do nothing because session ends.
						},
						onRequestTimeout: () => {
							this.onRequestTimeout(); // Do nothing because session ends.
						},
						onDialogError: () => {
							this.onDialogError(); // Do nothing because session ends.
						},
					},
				});
			})
			.catch(() => {
				onFailed.call(this);
			});

		function onSucceeded(
			this: NonRTCSession,
			response: IncomingResponse
		): void {
			if (this._status === Status.TERMINATED) {
				return;
			}

			this.sendRequest(JsSIP_C.ACK);

			// If it is a 2XX retransmission exit now.
			if (succeeded) {
				return;
			}

			// Handle Session Timers.
			this._handleSessionTimersInIncomingResponse(response);

			// Must have SDP answer.
			if (!response.body) {
				onFailed.call(this);

				return;
			} else if (
				!response.hasHeader('Content-Type') ||
				this.isWrongContentType(
					response.getHeader('Content-Type')!.toLowerCase()
				)
			) {
				onFailed.call(this);

				return;
			}

			const e: SDPEvent = {
				originator: 'remote',
				type: 'answer',
				sdp: response.body,
			};

			logger.debug('emit "sdp"');
			this.emit('sdp', e);

			const answer = new RTCSessionDescription({ type: 'answer', sdp: e.sdp });

			this._connectionPromiseQueue = this._connectionPromiseQueue
				.then(() => this._connection!.setRemoteDescription(answer))
				.then(() => {
					if (eventHandlers.succeeded) {
						eventHandlers.succeeded(response);
					}
				})
				.catch(error => {
					onFailed.call(this);

					logger.warn(
						'emit "peerconnection:setremotedescriptionfailed" [error:%o]',
						error
					);

					this.emit('peerconnection:setremotedescriptionfailed', error);
				});
		}

		function onFailed(this: NonRTCSession, response?: IncomingResponse): void {
			if (eventHandlers.failed) {
				eventHandlers.failed(response);
			}
			if (response?.status_code) {
				if (response.status_code >= 400 && response.status_code !== 488) {
					// In our case a failed reInvite is fatal
					this.onDialogError();
				}
			}
		}
	}

	/**
	 * Send UPDATE
	 */
	protected override _sendUpdate(options: ReofferOptions = {}): void {
		logger.debug('NonRTCSession.sendUpdate()');

		const extraHeaders = Utils.cloneArray(options.extraHeaders);
		const eventHandlers = Utils.cloneObject(options.eventHandlers);
		const rtcOfferConstraints =
			options.rtcOfferConstraints || this._rtcOfferConstraints || null;
		const sdpOffer = options.sdpOffer || false;

		let succeeded = false;

		const knownHdrs = this.#knownHeaders();

		if (knownHdrs.contentDisposition) {
			extraHeaders.push(knownHdrs.contentDisposition);
		}
		extraHeaders.push(`Contact: ${this.contact}`);

		// Session Timers.
		if (this._sessionTimers.running) {
			extraHeaders.push(
				`Session-Expires: ${this._sessionTimers.currentExpires};refresher=${this._sessionTimers.refresher ? 'uac' : 'uas'}`
			);
		}

		if (sdpOffer) {
			extraHeaders.push(knownHdrs.contentType);

			this._connectionPromiseQueue = this._connectionPromiseQueue
				.then(() => this._createLocalDescription('offer', rtcOfferConstraints))
				.then(sdp => {
					sdp = this._mangleOffer(sdp);

					const e: SDPEvent = { originator: 'local', type: 'offer', sdp };

					logger.debug('emit "sdp"');
					this.emit('sdp', e);

					this.sendRequest(JsSIP_C.UPDATE, {
						extraHeaders,
						body: sdp,
						eventHandlers: {
							onSuccessResponse: response => {
								onSucceeded.call(this, response);
								succeeded = true;
							},
							onErrorResponse: response => {
								onFailed.call(this, response);
							},
							onTransportError: () => {
								this.onTransportError(); // Do nothing because session ends.
							},
							onRequestTimeout: () => {
								this.onRequestTimeout(); // Do nothing because session ends.
							},
							onDialogError: () => {
								this.onDialogError(); // Do nothing because session ends.
							},
						},
					});
				})
				.catch(() => {
					onFailed.call(this);
				});
		}

		// No SDP.
		else {
			this.sendRequest(JsSIP_C.UPDATE, {
				extraHeaders,
				eventHandlers: {
					onSuccessResponse: response => {
						onSucceeded.call(this, response);
					},
					onErrorResponse: response => {
						onFailed.call(this, response);
					},
					onTransportError: () => {
						this.onTransportError(); // Do nothing because session ends.
					},
					onRequestTimeout: () => {
						this.onRequestTimeout(); // Do nothing because session ends.
					},
					onDialogError: () => {
						this.onDialogError(); // Do nothing because session ends.
					},
				},
			});
		}

		function onSucceeded(
			this: NonRTCSession,
			response: IncomingResponse
		): void {
			if (this._status === Status.TERMINATED) {
				return;
			}

			// If it is a 2XX retransmission exit now.
			if (succeeded) {
				return;
			}

			// Handle Session Timers.
			this._handleSessionTimersInIncomingResponse(response);

			// Must have SDP answer.
			if (sdpOffer) {
				if (!response.body) {
					onFailed.call(this);

					return;
				} else if (
					!response.hasHeader('Content-Type') ||
					this.isWrongContentType(
						response.getHeader('Content-Type')!.toLowerCase()
					)
				) {
					onFailed.call(this);

					return;
				}

				const e: SDPEvent = {
					originator: 'remote',
					type: 'answer',
					sdp: response.body,
				};

				logger.debug('emit "sdp"');
				this.emit('sdp', e);

				const answer = new RTCSessionDescription({
					type: 'answer',
					sdp: e.sdp,
				});

				this._connectionPromiseQueue = this._connectionPromiseQueue
					.then(() => this._connection!.setRemoteDescription(answer))
					.then(() => {
						if (eventHandlers.succeeded) {
							eventHandlers.succeeded(response);
						}
					})
					.catch(error => {
						onFailed.call(this);

						logger.warn(
							'emit "peerconnection:setremotedescriptionfailed" [error:%o]',
							error
						);

						this.emit('peerconnection:setremotedescriptionfailed', error);
					});
			}
			// No SDP answer.
			else if (eventHandlers.succeeded) {
				eventHandlers.succeeded(response);
			}
		}

		function onFailed(this: NonRTCSession, response?: IncomingResponse): void {
			if (eventHandlers.failed) {
				eventHandlers.failed(response);
			}
		}
	}

	/**
	 * Send an INFO. Unless `options.eventHandlers.succeeded` is given, a body
	 * of the matching content type in the response is reported as 'newInfo'.
	 */
	override sendInfo(
		contentType: string,
		body?: string,
		options: NonRTCSendInfoOptions = {}
	): void {
		logger.debug('NonRTCSession.sendInfo()');

		// Check Session Status.
		if (
			this._status !== Status.CONFIRMED &&
			this._status !== Status.WAITING_FOR_ACK &&
			this._status !== Status.PROVISIONAL_RESPONSE_RECEIVED
		) {
			throw new Exceptions.InvalidStateError(this._status);
		}

		const info = new RTCSession_Info(this);

		if (typeof options.eventHandlers?.succeeded === 'function') {
			info.on('succeeded', options.eventHandlers.succeeded);
		} else {
			info.on('succeeded', (event: InfoResponseEvent) => {
				logger.debug('NonRTCSession.sendInfo succeeded');
				if (event.response?.body) {
					const cthdr = event.response.hasHeader('Content-Type')
						? event.response.getHeader('Content-Type')!.toLowerCase()
						: undefined;

					if (cthdr?.startsWith(contentType)) {
						const e: InfoEvent = {
							info,
							request: undefined,
							...event,
						};

						this.newInfo(e);
					} else {
						logger.warn(
							`NonRTCSession.sendInfo: response content type mismatch: ${cthdr} != ${contentType}`
						);
					}
				} else if (event.response) {
					logger.debug('NonRTCSession.sendInfo: no response body');
				}
			});
		}

		if (typeof options.eventHandlers?.failed === 'function') {
			info.on('failed', options.eventHandlers.failed);
		} else {
			info.on('failed', () => {
				logger.debug('NonRTCSession.sendInfo failed');
			});
		}

		info.send(contentType, body, options);
	}
}
