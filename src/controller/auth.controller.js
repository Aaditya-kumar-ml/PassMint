import jwt from "jsonwebtoken";
import { asyncHandler } from "../utils/asyncHandler.js";
import { ApiError } from "../utils/ApiError.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { User } from "../models/user.models.js";

const options = {
    httpOnly : true,
    secure : false
}
const generateAccessAndRefreshTokens = async (userId) => {
  try {
    const user = await User.findById(userId);
    const accessToken = user.generateAccessToken();
    const refreshToken = user.generateRefreshToken();

    user.refreshToken = refreshToken;
    await user.save({ validateBeforeSave: false });

    return { accessToken, refreshToken };
  } catch (error) {
    throw new ApiError(
      500,
      "Something went wrong while generating auth tokens"
    );
  }
};
const registerUser = asyncHandler(async (req , res) => {
    const {name , email , password} = req.body;
    if([name , email , password].some((field) => {
        return typeof field !== "string" || field.trim() === "";
    })){
        throw new ApiError(400 , "Name , email and password are required");
    }

    const normalizedEmail = email.trim().toLowerCase();

    if(password.length < 8){
        throw new ApiError(400 , "Password must be at least 8 characters long");
    }

    const existingUser = await User.findOne({email : normalizedEmail});
    if(existingUser){
        throw new ApiError(409 , "User with this email already exists");
    }
    const user = await User.create({
        name : name.trim(),
        email : normalizedEmail,
        password: password
    });

    res.status(201)
    .json( new ApiResponse(
        201 , 
        user,
        "user registered successfully"
    ));
});

const loginUser = asyncHandler(async (req , res) => {
    const {email , password} = req.body;
    if([email , password].some((field) => {
        return typeof field !== "string" || field.trim() === "";
    })){
        throw new ApiError(400 , "Email and password are required");
    };

    const user = await User.findOne({email : email.trim().toLowerCase()}).
                 select("+password");

    if(!user){
        throw new ApiError(401 , "Invalid email and password");
    }
    

    const isPasswordValid = await user.isPasswordCorrect(password);
    if(!isPasswordValid){
        throw new ApiError(401 , "Invalid email or password");
    }

    const { accessToken , refreshToken } = await generateAccessAndRefreshTokens(user?._id);

    const loggedInUser = await User.findById(user._id);
    res.status(200)
    .cookie("accessToken" , accessToken , options)
    .cookie("refreshToken" , refreshToken , options)
    .json(
        new ApiResponse(
            200,
            loggedInUser,
            "User logged in successfully"
        )
    );
});

const logOutUser = asyncHandler(async (req, res) => {
  await User.findByIdAndUpdate(req.user._id, {
    $unset: { refreshToken: 1 },
  });

  return res
    .status(200)
    .clearCookie("accessToken", options)
    .clearCookie("refreshToken", options)
    .json(new ApiResponse(200, {}, "User logged out successfully"));
});


const refreshAccessToken = asyncHandler(async (req , res) => {
    const incomingRefreshToken = req.cookies?.refreshToken ||
                                 req.body?.refreshToken;

    if(!incomingRefreshToken){
        throw new ApiError(401 , "Refresh Token is missing");
    }

    try {
        const decodedToken = jwt.verify(incomingRefreshToken , process.env.REFRESH_TOKEN_SECRET);
        const user = await User.findById(decodedToken?._id).select("refreshToken");
        if(!user || incomingRefreshToken !== user.refreshToken){
            throw new ApiError(401 , "refresh token is expired");
        };

        const {accessToken , refreshToken} = await generateAccessAndRefreshTokens(user._id);
        res.status(200)
        .cookie("accessToken" , accessToken , options)
        .cookie("refreshToken" , refreshToken , options)
        .json(
            new ApiResponse(
                200,
                { accessToken , refreshToken },
                "Access token refresh"
            )
        );
    } catch (error) {
        throw new ApiError(401 , error?.message || "Invalid refresh token");
    }
})


export {
    registerUser,
    loginUser,
    logOutUser,
    refreshAccessToken
}