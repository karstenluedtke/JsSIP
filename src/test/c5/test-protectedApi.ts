// C5: protectedApi. Subclasses of RTCSession, such as NonRTCSession, can
// replace how the peer connection is created and how the requests that
// carry an offer are sent, and read the state they need for it.

import { once } from 'events';
import { type ReofferOptions, RTCSession, Status } from '../../RTCSession';
import { installWebRTC } from '../include/webrtc';
import { CalleePeer, finish, PEER_URI, startedUA } from './include/peers';

import '../include/common';

/**
 * Records what RTCSession calls and what a subclass sees, then lets
 * RTCSession carry on.
 */
class RecordingSession extends RTCSession {
	readonly calls: string[] = [];

	protected override _createRTCConnection(
		pcConfig: RTCConfiguration,
		rtcConstraints: object | null
	): void {
		super._createRTCConnection(pcConfig, rtcConstraints);
		this.calls.push(
			`createRTCConnection connection:${this._connection ? 'yes' : 'no'}`
		);
	}

	protected override _sendInitialRequest(
		mediaConstraints: MediaStreamConstraints,
		rtcOfferConstraints: RTCOfferOptions | undefined,
		mediaStream: MediaStream | null
	): void {
		this.calls.push(
			`sendInitialRequest status:${Status[this._status]} ruri:${String(
				this._request?.ruri
			)}`
		);
		super._sendInitialRequest(
			mediaConstraints,
			rtcOfferConstraints,
			mediaStream
		);
	}

	protected override _sendReinvite(options?: ReofferOptions): void {
		this.calls.push(`sendReinvite status:${Status[this._status]}`);
		super._sendReinvite(options);
	}

	protected override _sendUpdate(options?: ReofferOptions): void {
		this.calls.push(`sendUpdate status:${Status[this._status]}`);
		super._sendUpdate(options);
	}
}

function reoffer(start: (done: () => void) => boolean): Promise<void> {
	return new Promise((resolve, reject) => {
		if (!start(resolve)) {
			reject(new Error('the session refused to re-offer'));
		}
	});
}

describe('C5: the protected API of RTCSession', () => {
	beforeEach(() => {
		installWebRTC();
	});

	test('a subclass takes part in setting up and re-offering a call', async () => {
		const socket = new CalleePeer();
		const ua = await startedUA(socket);
		const session = new RecordingSession(ua);

		session.connect(PEER_URI, {
			mediaConstraints: { audio: true, video: false },
		});

		await once(session, 'confirmed');

		await reoffer(done => session.hold({}, done));
		await reoffer(done => session.unhold({ useUpdate: true }, done));

		await finish(ua, session);

		expect(session.calls).toEqual([
			'createRTCConnection connection:yes',
			`sendInitialRequest status:INIT ruri:${PEER_URI}`,
			'sendReinvite status:CONFIRMED',
			'sendUpdate status:CONFIRMED',
		]);
	});
});
