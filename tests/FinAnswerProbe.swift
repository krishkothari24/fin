import Foundation

/// Feed the same Swift code used on the iPhone fictional, read-only evidence.
/// This probe never opens Fin's storage, authenticates or opts in to a cloud request.
@main
struct FinAnswerProbe {
    static func main() async throws {
        guard FinQuestionModel.status == .available else {
            print("Apple's on-device model is unavailable on this Mac.")
            return
        }
        let data = FileHandle.standardInput.readDataToEndOfFile()
        let inputs = try JSONDecoder().decode([FinAnswerModel.Input].self, from: data)
        for input in inputs {
            let response = try await FinAnswerModel.answer(input, cloud: false, consent: false)
            print(String(decoding: try JSONEncoder().encode(response), as: UTF8.self))
        }
    }
}
