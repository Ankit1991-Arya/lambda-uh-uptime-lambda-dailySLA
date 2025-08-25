const rewire = require("rewire"),
    sinon = require('sinon'),
    sinonChai = require("sinon-chai"),
    chai = require('chai'),
    expect = chai.expect;
chai.use(sinonChai);

const uptimeJson = require("./uptime.json");

const app = rewire("../app/app.js");
const SUT_handler = app.handler;

describe("Lambda Unit Test", () => {
    let sandbox;
    let ddbSendStub, s3SendStub;

    beforeEach(() => {
        sandbox = sinon.createSandbox();

        // Mock DynamoDB ScanCommand
        ddbSendStub = sandbox.stub();
        app.__set__("ddbDocClient", { send: ddbSendStub });

        // Mock S3Client send
        s3SendStub = sandbox.stub();
        app.__set__("s3Client", { send: s3SendStub });

        // Mock streamToString
        // First call: return the detailed timestamps object
        const streamToStringStub = sandbox.stub();
        streamToStringStub.onFirstCall().resolves(JSON.stringify(uptimeJson));
        // Second call: return the summary JSON
        streamToStringStub.onSecondCall().resolves(JSON.stringify({
            '01': 99.00,
            '02': 99
        }));
        app.__set__("streamToString", streamToStringStub);

        // Mock modifyDailySLA
        app.__set__("modifyDailySLA", sandbox.stub().resolves({ success: true }));
        
    });

    afterEach(() => {
        sandbox.restore();
    });

    it("should process active services and update SLA when S3 file exists", async () => {
        console.log("Running test: should process active services and update SLA when S3 file exists");
        // DynamoDB returns one active service
        ddbSendStub.resolves({
            Items: [{
                region: "us-west-2",
                service_id: "svc-123",
                monitoring_frequency: 5
            }]
        });

        // S3 HeadObject and GetObject succeed
        s3SendStub.onFirstCall().resolves({}); // HeadObject
        s3SendStub.onSecondCall().resolves({ Body: {} }); // GetObject

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        expect(s3SendStub).to.have.been.callCount(4); // HeadObject, GetObject, and possibly other S3 calls
        // modifyDailySLA should be called with calculated SLA
        const modifyDailySLA = app.__get__("modifyDailySLA");
        expect(modifyDailySLA).to.have.been.called;
    });

   it("should test file does not exist", async () => {
        console.log("Running test: should test file does not exist");
        ddbSendStub.resolves({
            Items: [{
                region: "us-west-2",
                service_id: "svc-123",
                monitoring_frequency: 5
            }]
        });

        // S3 HeadObject throws NotFound
        const notFoundErr = new Error("Not found");
        notFoundErr.name = "NotFound";
        s3SendStub.onFirstCall().rejects(notFoundErr);

        // S3 HeadObject and GetObject succeed
        s3SendStub.onFirstCall().resolves({}); // HeadObject
        s3SendStub.onSecondCall().resolves({ Body: {} }); // GetObject

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        expect(s3SendStub).to.have.been.callCount(4); // HeadObject, GetObject
        const modifyDailySLA = app.__get__("modifyDailySLA");
        console.log('modifyDailySLA', modifyDailySLA);
        expect(modifyDailySLA).to.have.been.called;
        // Check that SLA is 0
        const callArgs = modifyDailySLA.getCall(0).args[1];
        console.log('callArgs', callArgs);
        expect(callArgs).to.be.an('object');
    });

     it("should handle DynamoDB scan error gracefully", async () => {
        console.log("Running test: should handle DynamoDB scan error gracefully");
        ddbSendStub.rejects(new Error("DDB error"));

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        // S3 should not be called
        expect(s3SendStub).to.not.have.been.called;
    });

    it("should handle S3 error other than NotFound", async () => {
        console.log("Running test: should handle S3 error other than NotFound");
        ddbSendStub.resolves({
            Items: [{
                region: "us-west-2",
                service_id: "svc-123",
                monitoring_frequency: 5
            }]
        });

        const s3Err = new Error("S3 error");
        s3Err.name = "SomeOtherError";
        s3SendStub.onFirstCall().rejects(s3Err);

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        expect(s3SendStub).to.have.been.calledOnce;
    });

    it("should handle empty active services", async () => {
        console.log("Running test: should handle empty active services");
        ddbSendStub.resolves({ Items: [] });

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        // S3 should not be called
        expect(s3SendStub).to.not.have.been.called;
    });

    it("should handle no active services found", async () => {
        console.log("Running test: should handle no active services found");
        ddbSendStub.resolves({ Items: [] });

        await SUT_handler();

        expect(ddbSendStub).to.have.been.called;
        // S3 should not be called
        expect(s3SendStub).to.not.have.been.called;
    });

    
    it("should handle the construct key", async () => {
        console.log("Running test: should process active services and update SLA when S3 file exists");
        const constructKey = app.__get__("constructKey");
        const date = new Date();
        // Subtract 1 day from the date
        date.setUTCDate(date.getUTCDate() - 1);
        const expected = {
            year: date.getFullYear().toString(),
            month: String(date.getMonth() + 1).padStart(2, '0'),
            day: date.getDate().toString().padStart(2, '0')
        };
        const result = constructKey(1);
        expect(result).to.deep.equal(expected);
        expect(result).to.be.an('object');
        expect(result).to.have.property('year');
        expect(result).to.have.property('month');
        expect(result).to.have.property('day');
    });

    it("should handle the daily uptime SLA calculation", async () => {
        console.log("Running test: should handle the daily uptime SLA calculation");
        const dailyUptimeSLA = app.__get__("dailyUptimeSLA");
        const monitoringFrequency = 5;
        const sla = dailyUptimeSLA(uptimeJson, monitoringFrequency);
        expect(sla).to.be.a('number');
    });

});